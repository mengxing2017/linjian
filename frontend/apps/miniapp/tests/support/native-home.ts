import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from 'vue/compiler-sfc'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const uniRequire = createRequire(require.resolve('@dcloudio/vite-plugin-uni/package.json'))
const { buildSync } = uniRequire('esbuild')
const compiler = uniRequire('@dcloudio/uni-mp-compiler')
// Use the installed WeChat Vue runtime, rather than Vue's DOM/custom renderer.
const runtimeCode = buildSync({
  entryPoints: [uniRequire.resolve('@dcloudio/uni-mp-vue')],
  bundle: true, platform: 'node', format: 'cjs', write: false,
  define: {
    'process.env.NODE_ENV': '"production"',
    __VUE_OPTIONS_API__: 'false', __VUE_PROD_DEVTOOLS__: 'false', __VUE_CREATED_DEFERRED__: 'false',
  },
}).outputFiles[0].text

export function nativeHome(load: () => Promise<unknown>) {
  const runtimeModule = { exports: {} as any }
  new Function('module', 'exports', runtimeCode)(runtimeModule, runtimeModule.exports)
  const runtime = runtimeModule.exports
  runtime.index = { getStorageSync: () => 0, setStorageSync() {}, showToast() {} }
  const errors: unknown[] = []
  let patches = 0, guardHit = false
  const cache = new Map<string, any>()
  const sourceRoot = new URL('../../src/features/operations/', import.meta.url)
  const context = {
    schoolContext: runtime.shallowReactive({ id: 'school', generation: 0 }),
    scopeKey: () => 'scope', onScopeChange: () => () => {},
  }
  const session = { session: runtime.reactive({ user: { id: 'user' } }) }
  const imports: Record<string, unknown> = {
    vue: runtime,
    './api': {
      MAX_HOME_BANNERS: 9, HOME_BANNER_RATIO: 4, HOME_BANNER_INTERVAL: 4000, HOME_BANNER_DURATION: 500,
      operationsApi: { display: load, event: async () => {} },
    },
    './policy': { uuid: () => 'cycle', popupKey: () => 'key', shouldPopup: () => false },
    '../media/files': {
      releaseImages() {}, pruneBannerImages() {}, removeBannerImage() {},
      bannerImageKey: (image: { image_url: string }) => image.image_url,
      bannerImagePath: async () => '/local-image',
    },
    '../school-context/context': context, '../identity/session': session,
    './banner-actions': { executeBannerAction: async () => {} },
    './BannerPreview.vue': { default: {} },
    './HomeShortcuts.vue': { default: {} },
    '../../shared/concurrency': { mapConcurrent: async (items: unknown[], read: (item: unknown) => unknown) => Promise.all(items.map(read)) },
  }
  function module(name: string, importer = sourceRoot): any {
    if (imports[name]) return imports[name]
    const url = new URL(name + (/\.(vue|json)$/.test(name) ? '' : '.ts'), importer)
    const filename = fileURLToPath(url)
    if (cache.has(filename)) return cache.get(filename)
    let source = readFileSync(filename, 'utf8')
    if (name.endsWith('.json')) return JSON.parse(source)
    if (name.endsWith('.vue')) {
      const { descriptor } = parse(source, { filename })
      source = compileScript(descriptor, {
        id: filename, inlineTemplate: true,
        templateOptions: {
          compiler,
          compilerOptions: {
            isTS: true, expressionPlugins: ['typescript'], mode: 'module',
            isNativeTag: tag => ['view', 'text', 'button', 'image', 'swiper', 'swiper-item'].includes(tag),
            miniProgram: { directive: 'wx:', class: { array: false }, event: { key: true }, slot: { dynamicSlotNames: true } },
          },
        },
      }).content
    }
    const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText
    const exports = {}
    cache.set(filename, exports)
    new Function('require', 'exports', output)((dependency: string) => module(dependency, url), exports)
    return exports
  }
  const Operations = module('./HomeOperations.vue').default
  const Banner = module('./HomeBannerCarousel.vue').default
  const app = runtime.createVueApp({})
  app.config.globalProperties.pruneComponentPropsCache = runtime.pruneComponentPropsCache
  app.config.errorHandler = (error: unknown) => errors.push(error)
  const root = app.mount()
  function setPath(target: any, path: string, value: unknown) {
    const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.')
    let current = target
    for (const key of keys.slice(0, -1)) current = current[key] ??= {}
    current[keys[keys.length - 1]] = value
  }
  function mount(component: any, props: any = {}, parent: any = null): any {
    let instance: any
    const children = new Map<string, any>()
    const scope = {
      data: {} as Record<string, any>, selectAllComponents: () => [],
      setData(diff: Record<string, unknown>, callback?: () => void) {
        // Production Vue omits its recursive-update warning. Stop feedback at a
        // fixed bound and assert guardHit explicitly; never hang the test worker.
        if (++patches > 80) { guardHit = true; callback?.(); return }
        for (const [key, value] of Object.entries(diff)) setPath(this.data, key, value)
        if (component === Operations) {
          for (const [key, value] of Object.entries(diff)) {
            if (typeof value !== 'string') continue
            const next = runtime.findComponentPropsData(value)
            if (!next || !('banners' in next)) continue
            let child = children.get(key)
            if (!child) { child = mount(Banner, next, instance); children.set(key, child); continue }
            const previous = runtime.toRaw(child.instance.props)
            if (Object.keys(previous).length !== Object.keys(next).length || Object.keys(next).some(name => next[name] !== previous[name])) {
              // Match uni-mp-weixin's updateComponentProps: its native uP
              // observer updates the child's render effect synchronously.
              runtime.updateProps(child.instance, next, previous, false)
              if (runtime.hasQueueJob(child.instance.update)) runtime.invalidateJob(child.instance.update)
              child.instance.update()
            }
          }
        }
        queueMicrotask(() => callback?.())
      },
    }
    const proxy = root.$createComponent({ type: component, props }, {
      mpType: 'component', parentComponent: parent,
      onBeforeSetup(value: any) { instance = value; Object.assign(instance.ctx, { $scope: scope, mpType: 'component', $mpPlatform: 'mp-weixin' }) },
    })
    return { instance, proxy, scope, children }
  }
  const mounted = mount(Operations)
  return {
    runtime, errors, mounted,
    get patches() { return patches }, get guardHit() { return guardHit },
    screen: runtime.getExposeProxy(mounted.instance),
    async settle() { await runtime.nextTick(); await Promise.resolve(); await runtime.nextTick() },
    dispose() {
      for (const child of mounted.children.values()) root.$destroyComponent(child.proxy)
      root.$destroyComponent(mounted.proxy)
    },
  }
}
