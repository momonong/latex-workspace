// Read the package manifests installed by pnpm in an isolated ColTex build stage.
const { readFileSync, readdirSync, existsSync } = require('node:fs')
const path = require('node:path')
const root = '/app/node_modules/.pnpm'
const packages = new Map()
for (const entry of readdirSync(root)) {
  const modules = path.join(root, entry, 'node_modules')
  if (!existsSync(modules)) continue
  for (const prefix of readdirSync(modules)) {
    const entries = prefix.startsWith('@') ? readdirSync(path.join(modules, prefix)).map(p => prefix + '/' + p) : [prefix]
    for (const name of entries) {
      const file = path.join(modules, name, 'package.json')
      if (!existsSync(file)) continue
      const pkg = JSON.parse(readFileSync(file, 'utf8'))
      packages.set(pkg.name + '@' + pkg.version, pkg.license?.type || pkg.license || 'UNSPECIFIED')
    }
  }
}
console.log(JSON.stringify(Object.fromEntries([...packages].sort()), null, 2))
