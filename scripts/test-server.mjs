process.env.PORT = '3100'
process.env.WS_PORT = '1235'
process.env.DATABASE_PATH = `data/playwright-${process.pid}.sqlite`
await import('../server.mjs')
