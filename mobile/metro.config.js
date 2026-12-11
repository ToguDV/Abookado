// Metro has to see the repository root, because the mobile client imports the
// wire types the server and the web client share (`../../../shared/*.ts`).
const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const projectRoot = __dirname
const repositoryRoot = path.resolve(projectRoot, '..')

const config = getDefaultConfig(projectRoot)

// `shared/` lives one level up: without it Metro answers "404 module not found"
config.watchFolders = [repositoryRoot]
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(repositoryRoot, 'node_modules'),
]

// A shared file is imported with its extension (`../../shared/books.ts`), which
// TypeScript requires for a NodeNext consumer and Metro does not accept as a
// module id. Strip it for local specifiers only, so a package name that happens
// to end in ".ts" is left alone.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const isLocal = moduleName.startsWith('.') || moduleName.startsWith('/')
  const specifier = isLocal ? moduleName.replace(/\.(ts|tsx)$/, '') : moduleName
  return context.resolveRequest(context, specifier, platform)
}

module.exports = config
