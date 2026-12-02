/* Runs inside the api container: the owner credential the load tests use.
 *   docker compose cp perf/seed.ts api:/app/seed.ts
 *   docker compose exec -T -e SEED_USER=owner -e SEED_PASSWORD=… api node --import tsx /app/seed.ts
 */
import { upsertOwner } from './server/auth/service.ts'
import { openDatabase } from './server/db.ts'

const db = openDatabase(process.env.DATABASE_PATH ?? '/data/library.db')
upsertOwner(db, process.env.SEED_USER ?? 'owner', process.env.SEED_PASSWORD ?? 'loadtest-password')
db.close()
console.log('seeded owner')
