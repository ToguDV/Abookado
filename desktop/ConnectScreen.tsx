import { Globe } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Collapsible } from '../src/components/Accordion'
import { Alert } from '../src/components/Alert'
import { Button } from '../src/components/Button'
import { TextField } from '../src/components/TextField'
import { ThemeToggle } from '../src/components/ThemeToggle'
import { Wordmark } from '../src/components/Wordmark'
import {
  connectServer,
  inDesktop,
  probeServer,
  readState,
  type DesktopState,
  type LoadFailure,
} from './lib/bridge'
import { composeAddress, splitAddress } from '../shared/serverAddress'

/* constant for the life of the page: this bundle is either in the app or not.
   The shell's screen is built by `vite.desktop.config.ts` into `dist-desktop/`
   and served from `app://library`; opened any other way, `window.libraryDesktop`
   is absent and there is nothing on the other end of a submit */
const IN_DESKTOP = inDesktop()

type Phase = 'idle' | 'probing' | 'connecting'

type Notice = {
  tone: 'info' | 'warning' | 'danger'
  title?: string
  message: string
  /** A server that did not answer like a library is still the owner's call:
   *  the address to open if they insist, already normalised by the probe. */
  connectAnyway?: string
}

function describe(error: unknown): string {
  if (typeof error === 'string') return error
  if (error instanceof Error) return error.message
  return 'Something went wrong.'
}

/* http is honest on a LAN box and a lie on the internet: the session cookie
   loses its Secure flag, so a password typed into a plain-http address
   crosses the network in the clear */
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/i
const PLAIN_HTTP = /^http:\/\//i

/**
 * The first-run screen: the app's whole memory is the address the owner types
 * here. Everything else lives on the server (ADR-0050), which is why this is a
 * door and not a library card.
 */
export function ConnectScreen() {
  const [state, setState] = useState<DesktopState | null>(null)
  const [host, setHost] = useState('')
  const [port, setPort] = useState('')
  /* the two address fields are prefilled once, on mount: a slow `readState`
     must not wipe what somebody is already typing, so any keystroke in either
     field wins over the saved server from then on */
  const typed = useRef(false)
  const [phase, setPhase] = useState<Phase>('idle')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  /* a library load that failed and put this window back (ADR-0055). It is
     the screen's own copy: the main process hands it over once, on the read
     that follows the failure, and clearing the copy here is what dismisses
     the alert when the owner submits or connects anyway */
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null)
  /* once the library window exists this one closes under us: a late error is
     noise, not a message anybody will read */
  const leaving = useRef(false)
  /* a notice appears above the form, so the keyboard stays on the button: the
     wrapper takes focus when a warning lands, which is also what announces it */
  const noticeRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!IN_DESKTOP) return
    let live = true
    readState()
      .then((next) => {
        if (!live) return
        setState(next)
        if (next.loadFailure) setLoadFailure(next.loadFailure)
        /* the field is focused on open: a slow `readState` must not wipe the
           first keystrokes of an owner who is already typing. The address
           that failed is prefilled ahead of the saved server when the field
           is empty, because it is the one this window reopened to ask about
           — the saved address can be the same server in another spelling,
           and the failure's origin is the canonical one the window loaded */
        const known = next.loadFailure?.address ?? next.server ?? ''
        const split = splitAddress(known)
        setHost((current) => (current.trim() || typed.current ? current : split.host))
        setPort((current) => (current.trim() || typed.current ? current : split.port))
      })
      .catch((error: unknown) => {
        if (live) setNotice({ tone: 'danger', message: describe(error) })
      })
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (notice) noticeRef.current?.focus()
  }, [notice])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (phase !== 'idle' || leaving.current) return

    const candidate = composeAddress(host, port, 'https')
    setFieldError(null)
    setNotice(null)
    /* a fresh attempt supersedes the failure that reopened this window: if
       this address also fails, the probe's own notice says so */
    setLoadFailure(null)
    if (!candidate) {
      setFieldError('Enter the address of your library.')
      return
    }

    setPhase('probing')
    try {
      const probe = await probeServer(candidate)
      setPhase('idle')
      if (probe.reachable) {
        /* the probe answers the origin it actually reached: `library.example`
           connects as `https://library.example` */
        void open(probe.url)
      } else {
        setNotice({
          tone: 'warning',
          title: 'No library answered',
          message: probe.message,
          connectAnyway: probe.url,
        })
      }
    } catch (error) {
      setPhase('idle')
      setFieldError(describe(error))
    }
  }

  async function open(target: string) {
    if (leaving.current) return
    leaving.current = true
    setPhase('connecting')
    /* connecting — from Connect anyway as much as from a probe — spends the
       failure alert: this window is being replaced by the library window,
       and if that load fails too the setup window returns with a fresh one */
    setLoadFailure(null)
    try {
      /* on success this window closes and the reader takes over */
      await connectServer(target)
    } catch (error) {
      leaving.current = false
      setPhase('idle')
      setNotice({ tone: 'danger', message: describe(error) })
    }
  }

  if (!IN_DESKTOP) return <NotTheApp />

  const typedAddress = composeAddress(host, port, 'https')
  const plainHttp = PLAIN_HTTP.test(typedAddress) && !LOOPBACK.test(typedAddress)
  const busy = phase !== 'idle'

  return (
    <div className="flex min-h-dvh flex-col bg-canvas px-4 pb-8 pt-6">
      <header className="mx-auto flex w-full max-w-sheet items-center justify-between gap-3">
        <Wordmark size="small" />
        <ThemeToggle />
      </header>

      <main className="flex flex-1 items-center justify-center py-8">
        <div className="w-full max-w-auth">
          <div className="mb-6 text-center">
            <p className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
              Desktop app
            </p>
            <h1 className="mt-2 font-display text-display tracking-tight text-ink">
              Where does your library live?
            </h1>
            <p className="mt-1.5 text-meta text-ink-soft">
              This window is a reader, not a copy. Your shelf, your position and your notes stay on
              your server — the same library you open in a browser or on a phone.
            </p>
          </div>

          {loadFailure && (
            /* the failure that put this window back, above the form it
               belongs to: the classified sentence from the shell process,
               the address it failed on, and the way back in with that same
               address — *Connect anyway* through the same `connectServer`
               path the probe warning uses, with no probe first: the load
               that just failed has already answered the reachability
               question by direct attempt */
            <Alert
              tone="danger"
              title={loadFailure.title}
              className="mb-4"
              action={
                <Button
                  variant="secondary"
                  onClick={() => void open(loadFailure.address)}
                >
                  Connect anyway
                </Button>
              }
            >
              {loadFailure.message}
              <span className="mt-1 block break-all font-mono">{loadFailure.address}</span>
            </Alert>
          )}

          {state?.overrideError && (
            <Alert tone="danger" title="LIBRARY_URL is not an address" className="mb-4">
              {state.overrideError}
            </Alert>
          )}

          {state?.source === 'environment' && !state.overrideError && (
            <Alert tone="info" className="mb-4">
              The address comes from <span className="font-mono">LIBRARY_URL</span>, which wins over
              the saved one for this launch — and is not written back to it.
            </Alert>
          )}

          {notice && (
            /* tabIndex -1: focusable by us, not a tab stop. It sits above the
               form, so the keyboard would otherwise never reach its action. */
            <div ref={noticeRef} tabIndex={-1}>
              <Alert
                tone={notice.tone}
                title={notice.title}
                className="mb-4"
                action={
                  notice.connectAnyway ? (
                    <Button
                      variant="secondary"
                      onClick={() => void open(notice.connectAnyway ?? typedAddress)}
                    >
                      Connect anyway
                    </Button>
                  ) : undefined
                }
              >
                {notice.message}
              </Alert>
            </div>
          )}

          {/* Native validation is off on purpose: `type="url"` refuses a bare
              domain (`library.example`), which is an address this app accepts
              and normalises — the browser would block a submit the shell
              process answers correctly. The field is checked here, and the
              shell process owns the rules. */}
          <form
            onSubmit={submit}
            noValidate
            className="rounded-2xl bg-paper p-5 ring-1 ring-inset ring-line/80 shadow-lift"
          >
            <div className="flex flex-col gap-4">
              <TextField
                label="Server address"
                name="server"
                type="url"
                inputMode="url"
                autoComplete="url"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
                icon={<Globe size={14} aria-hidden />}
                placeholder="https://library.example"
                value={host}
                error={fieldError ?? undefined}
                hint={
                  plainHttp
                    ? 'Plain http travels unencrypted: use https unless this is a machine on your own network.'
                    : 'A domain, or a machine on your network. The library answers at the address itself, not inside a folder.'
                }
                readOnly={busy}
                onChange={(event) => {
                  typed.current = true
                  setHost(event.target.value)
                  setFieldError(null)
                }}
              />

              {/* The port is its own field because it is the part of an
                  address the deployment owns, not the domain (ADR-0069).
                  Empty means the address decides: https:// keeps 443 and
                  http:// keeps 80; a bare host is completed to https://
                  (ADR-0070). */}
              <TextField
                label="Port"
                name="port"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                maxLength={5}
                placeholder="8787"
                value={port}
                hint="Leave it empty and the address decides: https:// keeps 443 and http:// keeps 80. A bare host is completed to https://."
                readOnly={busy}
                onChange={(event) => {
                  typed.current = true
                  setPort(event.target.value)
                  setFieldError(null)
                }}
              />
            </div>

            <Button type="submit" className="mt-5 w-full" disabled={busy}>
              {phase === 'probing' ? 'Checking…' : phase === 'connecting' ? 'Opening…' : 'Connect'}
            </Button>

            {/* the probe can take six seconds: say what is happening, where a
                reader that cannot see the label change will find it */}
            <p role="status" aria-live="polite" className="mt-3 text-center text-caption text-ink-muted">
              {phase === 'probing'
                ? 'Asking that address whether a library answers.'
                : phase === 'connecting'
                  ? 'Opening the library.'
                  : ''}
            </p>

            <p className="mt-3.5 text-center text-caption text-ink-muted">
              You sign in on the server, not here.
            </p>
          </form>

          <div className="mt-5">
            <Collapsible
              trigger={<span className="text-meta text-ink-soft">Where is this saved?</span>}
            >
              <p className="pb-1 text-caption text-ink-muted">
                One address, in a JSON file beside the app&apos;s config. No books, no session, no
                credentials.
              </p>
              <p className="break-all pb-3 font-mono text-caption text-ink-muted">
                {state?.configPath ?? '…'}
              </p>
            </Collapsible>
          </div>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-auth text-center text-caption text-ink-muted">
        Abookado desktop{state ? ` ${state.version}` : ''}
      </footer>
    </div>
  )
}

function NotTheApp() {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas px-4 py-8">
      <div className="mx-auto w-full max-w-auth">
        <Wordmark size="small" />
        <h1 className="mt-6 font-display text-display tracking-tight text-ink">
          This screen is the desktop app&apos;s door
        </h1>
        <p className="mt-2 text-body text-ink-soft">
          It needs the app window to read and save the address. In a browser, open your library&apos;s
          own address instead.
        </p>
      </div>
    </div>
  )
}
