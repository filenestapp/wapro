import { afterEach, expect, it, vi } from 'vitest'
import Dexie from 'dexie'
import { closeAllDatabases, closeUserDatabase, getCurrentDatabase, initializeDatabase } from '../../src/utils/database'
import { onDatabaseCreated } from '../../src/utils/database/created'

afterEach(async () => { vi.restoreAllMocks(); await closeAllDatabases() })

it('tells about every database that is open, and also about one that replaces a broken one', async () => {
  await initializeDatabase('created-open', { skipDefaults: true })
  await initializeDatabase('created-closed', { skipDefaults: true })
  await closeUserDatabase('created-closed')
  const listener = vi.fn()
  onDatabaseCreated(listener)
  expect(listener.mock.calls.map(([db]) => db.name)).toEqual(['WAProDatabase-created-open'])

  listener.mockClear()
  const open = Dexie.prototype.open
  vi.spyOn(Dexie.prototype, 'open').mockImplementationOnce(() => Dexie.Promise.reject(Object.assign(new Error('Not yet support for changing primary key'), { name: 'UpgradeError' })) as any)
    .mockImplementation(function (this: Dexie) { return open.call(this) })
  await initializeDatabase('created-broken', { skipDefaults: true })
  expect(listener).toHaveBeenCalledTimes(2)
  expect(listener).toHaveBeenLastCalledWith(getCurrentDatabase())
})
