import { buildApp } from '../../../gateway/dist/main.js'

// Exercise the actual built gateway middleware, with the renderer deliberately unstarted.
// The parent supplies the test-mode environment before this process imports runtime config.
const app = await buildApp({ useLoggerInstance: false })
const address = await app.listen({ port: 0, host: '127.0.0.1' })
process.stdout.write(`GATEWAY_READY=${address}\n`)
process.once('SIGTERM', async () => {
  await app.close()
  process.exit(0)
})
