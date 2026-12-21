import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { isGenre } from '../shared/books.ts'
import { foldForSearch } from '../shared/search.ts'

export type Db = Database.Database

/**
 * Append-only. `user_version` records how many have run, so a fresh database
 * and an existing one end up in the same shape.
 */
export const MIGRATIONS = [
  /* 1 — one owner, one credential. The check makes a second row impossible. */
  `
  create table user (
    id            integer primary key check (id = 1),
    username      text    not null unique collate nocase,
    password_hash text    not null,
    created_at    integer not null,
    updated_at    integer not null
  );
  `,
  /* 2 — opaque sessions. Only the SHA-256 of the cookie token is stored. */
  `
  create table session (
    token_hash text    primary key,
    user_id    integer not null references user(id) on delete cascade,
    created_at integer not null,
    expires_at integer not null,
    user_agent text
  );

  create index session_expires on session(expires_at);
  `,
  /* 3 — the catalogue: one canonical author per book, subjects accumulate. */
  `
  create table person (
    id         integer primary key autoincrement,
    name       text    not null collate nocase unique,
    sort_name  text    not null,
    created_at integer not null
  );

  create table book (
    id            integer primary key autoincrement,
    title         text    not null,
    format        text    not null check (format in ('epub', 'pdf', 'azw3')),
    path          text    not null unique,
    size          integer not null check (size > 0),
    hash          text    not null unique,
    original_name text    not null,
    language      text,
    cover_path    text,
    cover_mime    text,
    title_source  text    not null default 'file' check (title_source in ('file', 'filename')),
    added_at      integer not null,
    updated_at    integer not null
  );

  create index book_added_at on book(added_at desc);

  /* a book can have several authors, in the order the file lists them */
  create table book_author (
    book_id   integer not null references book(id) on delete cascade,
    person_id integer not null references person(id) on delete cascade,
    position  integer not null default 0,
    primary key (book_id, person_id)
  );

  create index book_author_person on book_author(person_id);

  create table tag (
    id   integer primary key autoincrement,
    name text    not null collate nocase,
    kind text    not null check (kind in ('genre', 'subject')),
    unique (name, kind)
  );

  create table book_tag (
    book_id integer not null references book(id) on delete cascade,
    tag_id  integer not null references tag(id) on delete cascade,
    primary key (book_id, tag_id)
  );
  `,
  /* 4 — reading memory. A CFI is only meaningful inside its own book. */
  `
  create table progress (
    book_id    integer primary key references book(id) on delete cascade,
    cfi        text    not null,
    fraction   real    not null check (fraction >= 0 and fraction <= 1),
    section    integer not null default 0 check (section >= 0),
    updated_at integer not null
  );

  create table annot (
    id         integer primary key autoincrement,
    book_id    integer not null references book(id) on delete cascade,
    kind       text    not null check (kind in ('bookmark', 'highlight', 'note')),
    cfi        text    not null,
    excerpt    text,
    note       text,
    color      text    not null default 'moss' check (color in ('moss', 'sage', 'sand', 'opal')),
    created_at integer not null,
    updated_at integer not null
  );

  create index annot_book on annot(book_id, created_at desc);
  `,
  /* 5 — the client's capture time, kept apart from the server's `updated_at`.
   * NULL means "written without a client timestamp" (a legacy row or an old
   * client), which never outranks a capture time. */
  `
  alter table progress add column captured_at integer;
  `,
  /* 6 — an annotation's id is minted where the annotation is created, because
   * a highlight can be made with no network and needs an identity before it
   * can be sent (ADR-0037). Existing rows get one in the rebuild; the UUID
   * shape is what the route validates, so they get one of those. */
  `
  create table annot_next (
    id         text    primary key,
    book_id    integer not null references book(id) on delete cascade,
    kind       text    not null check (kind in ('bookmark', 'highlight', 'note')),
    cfi        text    not null,
    excerpt    text,
    note       text,
    color      text    not null default 'moss' check (color in ('moss', 'sage', 'sand', 'opal')),
    created_at integer not null,
    updated_at integer not null
  );

  insert into annot_next (id, book_id, kind, cfi, excerpt, note, color, created_at, updated_at)
  select lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
         substr(lower(hex(randomblob(2))), 2) || '-' ||
         substr('89ab', (random() & 3) + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' ||
         lower(hex(randomblob(6))),
         book_id, kind, cfi, excerpt, note, color, created_at, updated_at
    from annot
   /* a row whose book is gone cannot satisfy the new foreign key, and one
      orphan would abort the migration and the boot with it */
   where exists (select 1 from book where book.id = annot.book_id)
   order by id;

  drop table annot;
  alter table annot_next rename to annot;

  create index annot_book on annot(book_id, created_at desc);
  `,
  /* 7 — the shelf is a page, not the whole library (ADR-0039). A keyset cursor over
   * (added_at desc, id desc) needs both columns in one index; the single-column
   * index it replaces is covered by this one's leftmost prefix. The rail orders
   * by the progress clock, so that column gets one too. */
  `
  create index book_added_at_id on book(added_at desc, id desc);
  drop index book_added_at;

  create index progress_updated_at on progress(updated_at desc);
  `,
  /* 8 — a delete is a tombstone, not a disappearance: two devices converge on
   * one annotation set by id, and a create replayed after the delete has to
   * find the record that says the id is gone (ADR-0040). NULL means live, so
   * every row written before this migration stays visible. `updated_at` keeps
   * describing the content; the tombstone's own clock is `deleted_at`. */
  `
  alter table annot add column deleted_at integer;

  /* the list query filters tombstones out, so it gets an index that already
   * has only the rows it returns */
  create index annot_live on annot(book_id, created_at desc) where deleted_at is null;
  `,
  /* 9 — a session slides with a write budget, and a login failure survives a
   * restart (ADR-0041). `renewed_at` is the last time the expiry moved; NULL
   * means "never renewed" and `created_at` is the budget's start. The throttle
   * table replaces the in-memory Map: one row per client address, pruned by
   * `reset_at`. */
  `
  alter table session add column renewed_at integer;

  create table login_failure (
    key      text    primary key,
    count    integer not null check (count > 0),
    reset_at integer not null
  );

  create index login_failure_reset on login_failure(reset_at);
  `,
  /* 10 — the owner may put their own image on a book (ADR-0044). The cover the
   * file carried stays in `cover_path`, so removing the owner's image restores
   * it instead of losing it; `cover_version` is what the client puts in the
   * cover URL, because a browser may hold a jacket in its HTTP cache under one
   * address and a replacement has to be a new one. */
  `
  alter table book add column custom_cover_path text;
  alter table book add column custom_cover_mime text;
  alter table book add column cover_version integer not null default 0;
  `,
  /* 11 — search is an index, not a scan (ADR-0046). A needle used to be
   * `fold(title) like '%…%'` plus two correlated subqueries: the fold function
   * runs in JavaScript, so no index could ever answer it and every search read
   * the whole library — 8 ms at 300 books, 136 ms at 3,000. `book_search` is an
   * FTS5 index over the same fields, with the trigram tokenizer so a *substring*
   * is what is matched (the folding rule and the hyphen spelling the client
   * already applies stay the contract, ADR-0039). Triggers keep the index exact
   * for every writer; the chip row gets an index for the same reason: 12 genres
   * over 36,000 links was a 5 ms scan with a temp b-tree.
   */
  `
  create index book_tag_tag on book_tag(tag_id);

  create virtual table book_search using fts5(
    title,
    authors,
    tags,
    tags_spaced,
    tokenize = 'trigram'
  );

  /* The triggers are the guarantee, not an optimisation: a row written straight
     into book (a fixture, a migration, a future route) is searchable by title
     without anyone remembering to refresh an index. book_author and
     book_tag are the only other writers, and they cascade from the book. */
  create trigger book_search_book_ai after insert on book begin
    insert into book_search (rowid, title, authors, tags, tags_spaced)
    values (new.id, fold(new.title), '', '', '');
  end;

  create trigger book_search_book_au after update of title on book begin
    update book_search set title = fold(new.title) where rowid = new.id;
  end;

  create trigger book_search_book_ad after delete on book begin
    delete from book_search where rowid = old.id;
  end;

  /* authors are joined with a newline: a phrase a person types never contains
     one, so "lovelace grace" cannot match across two authors of one book */
  create trigger book_search_author_ai after insert on book_author begin
    update book_search set authors = (
      select coalesce(group_concat(fold(p.name), char(10)), '')
        from book_author ba join person p on p.id = ba.person_id
       where ba.book_id = new.book_id
    ) where rowid = new.book_id;
  end;

  create trigger book_search_author_ad after delete on book_author begin
    update book_search set authors = (
      select coalesce(group_concat(fold(p.name), char(10)), '')
        from book_author ba join person p on p.id = ba.person_id
       where ba.book_id = old.book_id
    ) where rowid = old.book_id;
  end;

  /* both tag spellings are indexed: "science-fiction" and "science fiction" are
     the same tag to a reader, and the file's own spelling is what is stored */
  create trigger book_search_tag_ai after insert on book_tag begin
    update book_search set
      tags = (
        select coalesce(group_concat(fold(t.name), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = new.book_id
      ),
      tags_spaced = (
        select coalesce(group_concat(replace(fold(t.name), '-', ' '), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = new.book_id
      )
     where rowid = new.book_id;
  end;

  create trigger book_search_tag_ad after delete on book_tag begin
    update book_search set
      tags = (
        select coalesce(group_concat(fold(t.name), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = old.book_id
      ),
      tags_spaced = (
        select coalesce(group_concat(replace(fold(t.name), '-', ' '), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = old.book_id
      )
     where rowid = old.book_id;
  end;

  /* A rename is the one write that changes indexed text without touching
     book_author or book_tag: nothing renames a person or a tag today, and the
     trigger is what keeps "the index is exact" a fact rather than a promise. */
  create trigger book_search_person_au after update of name on person begin
    update book_search set authors = (
      select coalesce(group_concat(fold(p.name), char(10)), '')
        from book_author ba join person p on p.id = ba.person_id
       where ba.book_id = book_search.rowid
    ) where rowid in (select book_id from book_author where person_id = new.id);
  end;

  create trigger book_search_tag_name_au after update of name on tag begin
    update book_search set
      tags = (
        select coalesce(group_concat(fold(t.name), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = book_search.rowid
      ),
      tags_spaced = (
        select coalesce(group_concat(replace(fold(t.name), '-', ' '), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = book_search.rowid
      )
     where rowid in (select book_id from book_tag where tag_id = new.id);
  end;

  /* existing shelves: one pass, before any request can arrive */
  insert into book_search (rowid, title, authors, tags, tags_spaced)
  select b.id,
         fold(b.title),
         coalesce((
           select group_concat(fold(p.name), char(10))
             from book_author ba join person p on p.id = ba.person_id
            where ba.book_id = b.id
         ), ''),
         coalesce((
           select group_concat(fold(t.name), char(10))
             from book_tag bt join tag t on t.id = bt.tag_id
            where bt.book_id = b.id
         ), ''),
         coalesce((
           select group_concat(replace(fold(t.name), '-', ' '), char(10))
             from book_tag bt join tag t on t.id = bt.tag_id
            where bt.book_id = b.id
         ), '')
    from book b;
  `,
  /* 12 — the annotation page had no index that could serve its order (ADR-0047).
   * `annot_live` was `(book_id, created_at desc)`, and every index carries the
   * rowid ascending, so `created_at desc, rowid desc` needed a temp b-tree for
   * the last term and a deep page cost more than the first. The tiebreaker is
   * the client-minted id: immutable, unique, and a key a page cursor can name.
   */
  `
  drop index annot_live;
  create index annot_live on annot(book_id, created_at desc, id desc) where deleted_at is null;
  `,
  /* 13 — a spent budget admits a probe, it does not lock the door (ADR-0048).
   * `probe_at` is when the next attempt may reach the scrypt check: without it a
   * burst of failures from one address — a shared NAT, or someone who dislikes
   * the owner — kept the right password out for the whole window. NULL means
   * "never probed since this row's window opened". */
  `
  alter table login_failure add column probe_at integer;
  `,
  /* 14 — a device token for the native client, which has no cookie jar to keep
   * a session in. As with `session`, only the SHA-256 of the token is stored;
   * `revoked_at` is the removal record (NULL while the token is live), and
   * `last_used_at` is throttled by the lookup, not written per request. */
  `
  create table device_token (
    id           text    primary key,
    user_id      integer not null references user(id) on delete cascade,
    token_hash   text    not null unique,
    label        text    not null,
    created_at   integer not null,
    last_used_at integer,
    expires_at   integer not null,
    revoked_at   integer
  );

  create index device_token_user on device_token(user_id);
  `,
  /* 15 — two engines, two position dialects. The web reader stores a foliate
   * CFI; the Android reader stores a Readium locator. The string stays in
   * `cfi` either way (an opaque value to the server), and `dialect` says how
   * to read it. The default covers every existing row: all of them are CFIs. */
  `
  alter table progress add column dialect text not null default 'cfi'
    check (dialect in ('cfi', 'locator'));
  alter table annot add column dialect text not null default 'cfi'
    check (dialect in ('cfi', 'locator'));
  `,
  /* 16 — a note edit is ordered by the client's capture time too (ADR-0078).
   * `created_at` dates the row and `updated_at` is the server's clock when it
   * changed; neither can say when the *content* was captured by the device that
   * wrote it, which is the pair a second device's patch has to be compared
   * against. NULL means the writer carried no capture (a legacy row, or an
   * older shell, whose patch keeps last-write-wins). */
  `
  alter table annot add column captured_at integer;
  `,
  /* 17 — a position carries the resource of the chapter it sits in (ADR-0087).
   * `section` is a spine ordinal, and the phone derives it from the positions
   * list, so a spine item that list does not report shifts every later one; the
   * href names the chapter without a number. The string is the writer's form —
   * foliate's zip-root path on the web, an absolute URL on the phone — and is
   * opaque to the server. NULL means the writer carried none, which is every
   * row written before the column and any winning write that omits it. */
  `
  alter table progress add column href text;
  `,
  /* 18 — a position carries where inside its chapter it sits (ADR-0089).
   * `fraction` is a whole-book measure and the two engines weigh a book
   * differently, so by a given chapter the totals have drifted apart and a page
   * inside it is unrecoverable from that column. `chapter_fraction` measures the
   * one resource both engines can agree on: foliate's fraction-in-section, and
   * Readium's `locations.progression`, which are the same text measured the same
   * way. NULL means the writer measured none — a PDF, whose section is the page,
   * a client older than the column, or a winning write that omits it. */
  `
  alter table progress add column chapter_fraction real;
  `,
  /* 19 — the device bearer token is gone with the native client it existed for
   * (ADR-0095). Migration 14 stays where it is — migrations are append-only and
   * an existing library ran it — so the drop is its own step: the owner's
   * credential, its sessions and the cookie are the whole surface now, and a
   * table nothing writes is a credential nobody rotates. `drop table` takes the
   * index in migration 14 with it. */
  `
  drop table if exists device_token;
  `,
  /* 20 — a stored genre outside the closed set is not on the wire (ADR-0038),
   * but migration 11's tag triggers indexed every `kind = 'genre'` row, so an
   * older library could still be found by a genre its summary hides. The
   * tag subqueries ask the same guard the repository does, and the backfill is
   * recomputed once so a row already written loses the stale text. */
  `
  drop trigger book_search_tag_ai;
  drop trigger book_search_tag_ad;
  drop trigger book_search_tag_name_au;

  create trigger book_search_tag_ai after insert on book_tag begin
    update book_search set
      tags = (
        select coalesce(group_concat(fold(t.name), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = new.book_id
           and (t.kind = 'subject' or is_genre(t.name))
      ),
      tags_spaced = (
        select coalesce(group_concat(replace(fold(t.name), '-', ' '), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = new.book_id
           and (t.kind = 'subject' or is_genre(t.name))
      )
     where rowid = new.book_id;
  end;

  create trigger book_search_tag_ad after delete on book_tag begin
    update book_search set
      tags = (
        select coalesce(group_concat(fold(t.name), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = old.book_id
           and (t.kind = 'subject' or is_genre(t.name))
      ),
      tags_spaced = (
        select coalesce(group_concat(replace(fold(t.name), '-', ' '), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = old.book_id
           and (t.kind = 'subject' or is_genre(t.name))
      )
     where rowid = old.book_id;
  end;

  create trigger book_search_tag_name_au after update of name on tag begin
    update book_search set
      tags = (
        select coalesce(group_concat(fold(t.name), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = book_search.rowid
           and (t.kind = 'subject' or is_genre(t.name))
      ),
      tags_spaced = (
        select coalesce(group_concat(replace(fold(t.name), '-', ' '), char(10)), '')
          from book_tag bt join tag t on t.id = bt.tag_id
         where bt.book_id = book_search.rowid
           and (t.kind = 'subject' or is_genre(t.name))
      )
     where rowid in (select book_id from book_tag where tag_id = new.id);
  end;

  delete from book_search;

  insert into book_search (rowid, title, authors, tags, tags_spaced)
  select b.id,
         fold(b.title),
         coalesce((
           select group_concat(fold(p.name), char(10))
             from book_author ba join person p on p.id = ba.person_id
            where ba.book_id = b.id
         ), ''),
         coalesce((
           select group_concat(fold(t.name), char(10))
             from book_tag bt join tag t on t.id = bt.tag_id
            where bt.book_id = b.id
              and (t.kind = 'subject' or is_genre(t.name))
         ), ''),
         coalesce((
           select group_concat(replace(fold(t.name), '-', ' '), char(10))
             from book_tag bt join tag t on t.id = bt.tag_id
            where bt.book_id = b.id
              and (t.kind = 'subject' or is_genre(t.name))
         ), '')
    from book b;
  `,
]

export function openDatabase(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })

  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  /* FULL, not NORMAL: WAL with `synchronous = NORMAL` does not fsync the log
   * at commit, so an acknowledged write — a highlight the reader has already
   * shown as saved, a position the drawer wrote down — is gone when the host
   * reboots or loses power mid-checkpoint (ADR-0074). The cost is one fsync per
   * write transaction on a single-owner box whose progress writes are debounced
   * to about one a second. */
  db.pragma('synchronous = FULL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  /* the one folding rule both the client filter and the server search use
   * (ADR-0039); deterministic, so SQLite may reuse an answer within a statement */
  db.function('fold', { deterministic: true }, (value) =>
    typeof value === 'string' ? foldForSearch(value) : '',
  )
  /* the search triggers ask this guard, so a genre tag outside the closed set
   * is not indexed either (ADR-0038) */
  db.function('is_genre', { deterministic: true }, (value) =>
    typeof value === 'string' && isGenre(value) ? 1 : 0,
  )
  migrate(db)
  return db
}

/**
 * Close the database without leaving committed frames in the write-ahead log,
 * so a copy taken with the server stopped is the whole library and a restart
 * has nothing to replay. `TRUNCATE` is the checkpoint a passive one is not: it
 * empties the log instead of racing the next writer for room in it.
 * `:memory:` has no log to fold back, which is what the guard skips.
 */
export function closeDatabase(db: Db) {
  if (db.pragma('journal_mode', { simple: true }) === 'wal') {
    db.pragma('wal_checkpoint(TRUNCATE)')
  }
  db.close()
}

function migrate(db: Db) {
  const applied = db.pragma('user_version', { simple: true }) as number

  for (let version = applied; version < MIGRATIONS.length; version += 1) {
    db.transaction(() => {
      db.exec(MIGRATIONS[version])
      db.pragma(`user_version = ${version + 1}`)
    })()
  }
}
