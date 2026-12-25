import notFound from './404.html'
import home from './index.html'

const server = Bun.serve({
  port: 3000,
  development: true,
  routes: { '/': home, '/*': notFound },
})
console.log(`${server.url}`)
