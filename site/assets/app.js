/* abap-cli project site — interactions, i18n, data rendering. */
(() => {
  'use strict';

  const DATA = Array.isArray(window.ABAP_OBJECTS) ? window.ABAP_OBJECTS : [];
  const CATEGORIES = Array.isArray(window.ABAP_CATEGORIES) ? window.ABAP_CATEGORIES : [];
  const COMMAND_SCHEMAS = window.ABAP_COMMANDS && typeof window.ABAP_COMMANDS === 'object' ? window.ABAP_COMMANDS : {};
  const STATS = window.ABAP_STATS || { total: DATA.length, create: 0, pull: 0, push: 0, delete: 0, readOnly: 0 };
  const shotMode = new URLSearchParams(window.location.search).get('shot') === '1';
  const reduceMotion = shotMode || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));

  const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

  /* ---------------------------------------------------------------- i18n */
  const ZH = {
    'meta.title': 'abap-cli — 为 ABAP 而生的 Vibe coding',
    'meta.description': '把 SAP 对象拉到编辑器里，改完推回 SAP；锁、激活和传输都已处理好。52 种对象类型、统一契约、为 agent 设计。',
    'nav.loop': '怎么工作',
    'nav.types': '对象类型',
    'nav.commands': '命令',
    'nav.architecture': '架构',
    'nav.trust': '安全',
    'nav.docs': '文档',
    'nav.skip': '跳到主要内容',
    'hero.eyebrow': '开源 ABAP 开发工具',
    'hero.lede': '把 SAP 对象拉到编辑器里，让 agent 跑完整条循环。<strong>abap-cli</strong> 处理加锁、激活和传输，你在文件里工作——而不是在 SE80。',
    'hero.cta1': '60 秒上手',
    'hero.cta2': '在 GitHub 加星',
    'common.copy': '复制',
    'hero.fact1': '种对象类型',
    'hero.fact2': '个命令',
    'hero.fact3': '个 agent skills',
    'hero.fact4': '套输出契约',
    'terminal.connected': '已连接',
    'terminal.tabYou': '你',
    'terminal.tabAgent': 'Agent',
    'terminal.hint': '同一个 CLI · 同一种文本输出',
    'terminal.types': '种对象类型',
    'terminal.channels': '两条通道',
    'loop.eyebrow': '工作流',
    'loop.title': '你的编辑器，<br>就是新的 <span class="mark">SE80</span>。',
    'loop.lede': '以前改一行 ABAP 要逛一圈 GUI；abap-cli 把它压缩成<strong>一次文件编辑和一次 push</strong>。',
    'loop.before': '没有 abap-cli',
    'loop.swapHint': '可切换对比',
    'loop.beforeCount': '步',
    'loop.flowPull': '拉取',
    'loop.flowEdit': '编辑',
    'loop.flowPush': '推送',
    'loop.beforeTitle': '一次修改，七次上下文切换。',
    'loop.beforeStep1': '启动 SAP GUI',
    'loop.beforeStep2': '打开对应事务（SE80 / SE24 / SE38 / SE11）',
    'loop.beforeStep3': '进入修改模式（对象自动加锁）',
    'loop.beforeStep4': '修改源码或定义',
    'loop.beforeStep5': '保存并选择传输请求',
    'loop.beforeStep6': '检查语法并激活',
    'loop.beforeStep7': '退出修改模式（释放锁）',
    'loop.beforeFoot': '每一步都是一次上下文切换。',
    'loop.after': '使用 abap-cli',
    'loop.afterTitle': '一个文件，一次 push。',
    'loop.afterComment': '用任意编辑器修改',
    'loop.afterFoot': '加锁、激活和传输请求都已处理。',
    'loop.metricCommands': '命令',
    'loop.metricGui': 'GUI 界面',
    'loop.metricTransport': '传输请求',
    'features.eyebrow': '功能短片',
    'features.title': '看它跑起来。<br>少读一点。',
    'features.lede': '四个短片串起文件、双通道、传输请求与 agent 循环。点选场景，或让它自动播放。',
    'reel.tab1': '文件',
    'reel.tab2': '通道',
    'reel.tab3': '传输',
    'reel.tab4': 'Agent',
    'reel.kicker1': '本地文件 · AFF 扁平布局',
    'reel.filesTitle': '像改文件一样改 ABAP。',
    'reel.filesDesc': '一个 <code>src/</code>，所有产物都在明面上。用任意编辑器修改，<code>abap push</code> 负责锁 → 写 → 激活 → 解锁。',
    'reel.kicker2': '两条通道 · 一个 CLI',
    'reel.channelsTitle': '源码走 ADT，其余走 ICF。',
    'reel.channelsDesc': '标准 ADT REST 覆盖源对象；捆绑在 <code>/sap/abap_cli</code> 的服务补齐 DDIC、表数据、报表与运行时读取。',
    'reel.kicker3': '传输请求 · 内置',
    'reel.transportsTitle': '一次 push，传输请求自动落地。',
    'reel.transportsDesc': '创建、列出、解析、分配传输请求。<code>abap push</code> 按对象解析，也可以直接传 <code>--tr</code>。',
    'reel.kicker4': 'Agent 循环 · 自描述',
    'reel.agentsTitle': 'CLI 是工具，agent 负责驱动。',
    'reel.agentsDesc': 'agent 直接阅读紧凑的默认文本，按 <code>Error [&lt;CODE&gt;]:</code> 分支并恢复；<code>--json</code> 留给脚本。',
    'reel.hint': '自动播放',
    'reel.paused': '已暂停',
    'reel.pause': '暂停',
    'reel.play': '播放',
    'reel.oneSurface': '一个命令入口',
    'reel.adtLabel': '源对象',
    'reel.adtDetail': '搜索 · 加锁 · 激活',
    'reel.icfLabel': 'DDIC · 数据 · 运行时',
    'reel.icfDetail': 'abap deploy --yes · 每个系统一次',
    'reel.request': '传输请求',
    'reel.requestCard': '请求',
    'reel.requestName': '功能开发',
    'reel.tStep1': '解析',
    'reel.loop2': '发现',
    'reel.loop3': '分支',
    'reel.loop4': '恢复',
    'agent.eyebrow': '为 agent 设计',
    'agent.title': 'CLI 是工具。<br>Agent 负责驱动。',
    'agent.lede': '默认输出是为 agent 设计的紧凑文本：直接读 <code>Error [&lt;CODE&gt;]:</code> 和退出码恢复，无需解析 JSON；脚本需要字段时再加 <code>--json</code>。',
    'agent.bullet1': '<strong>自描述。</strong> <code>abap &lt;cmd&gt; --schema --json</code> 返回参数、选项、允许值、示例和错误。',
    'agent.bullet2': '<strong>稳定退出码。</strong> 0–9 与错误类别一一对应，重试和升级路径是确定的。',
    'agent.bullet3': '<strong>渐进上下文。</strong> 6 个 skills 先按名称和描述加载，只有任务需要时才读正文。',
    'agent.outputNote': '默认文本输出',
    'agent.mcpTitle': '作为 MCP 服务器使用',
    'agent.mcpDesc': '默认暴露 12 个只读 CLI 工具；加 <code>--allow-write</code> 启用写与执行工具。同一个 CLI，同一套契约。',
    'agent.mcpLink': 'MCP 说明',
    'agent.exitLabel': '退出码',
    'types.eyebrow': '覆盖范围',
    'types.title': '<span data-stat="total">52</span> 种对象类型。一个扁平 <span class="mark">src/</span>。',
    'types.lede': '源对象、DDIC、CDS、RAP、服务、安全和 AFF 基础对象。按类别、通道或能力筛选，看清哪些走 ADT、哪些需要内置 ICF 服务。',
    'types.channelAll': '全部',
    'types.channelAuto': '自动',
    'types.capability': '能力',
    'types.capAll': '全部能力',
    'types.capCreate': '可创建',
    'types.capPush': '可推送',
    'types.capDelete': '可删除',
    'types.capReadonly': '只读拉取',
    'types.legendYes': '直接支持',
    'types.legendFile': '需要 --file',
    'types.legendTmp': '仅本地包',
    'types.colType': '类型',
    'types.colObject': '对象',
    'types.colCreate': '创建',
    'types.colPull': '拉取',
    'types.colPush': '推送',
    'types.colDelete': '删除',
    'types.colChannel': '通道',
    'types.colArtifacts': '本地产物',
    'types.empty': '没有匹配的对象类型。',
    'types.reset': '重置筛选',
    'types.foot': '<strong>50</strong> 种可创建 · <strong>48</strong> 种可写 · <strong>2</strong> 种只读。矩阵由 <code>docs/supported.md</code> 生成。',
    'types.full': '完整类型参考',
    'commands.eyebrow': '命令面',
    'commands.title': '39 个命令。<br>每一个都自描述。',
    'commands.lede': '搜索、展开并复制每条命令 <code>--schema --json</code> 里的真实参数与示例。',
    'commands.full': '完整命令参考',
    'commands.empty': '没有匹配的命令。',
    'commands.reset': '清空搜索',
    'arch.eyebrow': '架构',
    'arch.title': '三层。两条通道。',
    'arch.lede': '一个轻量 TypeScript CLI、一个内置 ABAP 服务，加上 agent markdown。没有别的要托管，也没有中间件横在编辑器和 SAP 之间。',
    'arch.agent': 'Agent',
    'arch.editor': '你的编辑器',
    'arch.adt': 'SAP ADT REST',
    'arch.adtDesc': '源对象、搜索、加锁、检查和激活。',
    'arch.icf': '内置 ABAP 服务',
    'arch.icfDesc': 'DDIC、SICF、表数据、报表、MIME 和运行时读取。',
    'arch.sap': '你的 SAP 系统',
    'arch.sapDetail': 'S/4HANA · ECC · 一次部署，全程纯文本输出',
    'trust.eyebrow': '安全与边界',
    'trust.title': '默认安全。<br>边界讲清楚。',
    'trust.lede': '密码不进项目文件，守卫拦在每次写入之前。细节都在文档里。',
    'trust.credTitle': '密码不落项目文件',
    'trust.password': '密码',
    'trust.keychain': 'OS keychain',
    'trust.vault': '加密 vault',
    'trust.never': '绝不写入',
    'trust.credDesc': '密码写入 OS keychain，或在无头主机回退到 AES-256-GCM vault（<code>~/.abap-cli/vault/</code>，0600）——绝不进 <code>.abap.json</code>、<code>.env</code> 或日志。',
    'trust.cred1': '环境变量覆盖（<code>SAP_URL</code>、<code>SAP_USER</code>、<code>SAP_PASSWORD</code> 等）仅运行时有效；只有显式 <code>--with-passwords</code> 才会导出密码。',
    'trust.cred2': 'TLS 信任按 profile 管理（<code>--ca</code>；<code>--insecure</code> 仅供开发）。仅支持 basic 认证。',
    'trust.limitsTitle': '边界，先讲清楚',
    'trust.limit1': '<strong>仅 basic 认证</strong>——不支持 X.509 客户端证书、浏览器 SSO 或 Kerberos。',
    'trust.limit2': '<strong>一次部署。</strong> DDIC、表数据、报表与 <code>run --method</code> 需要 <code>abap deploy</code>；较旧的 ECC 系统 ADT 端点更少。',
    'trust.limit3': '<strong>通道有边界。</strong> SM59 只覆盖 HTTP 目标；<code>ENHO</code> / <code>ENHS</code> 只读拉取。textpool 写入取决于 ADT text-elements 端点。',
    'trust.limit4': '<strong>不在范围：</strong>SAPscript / Smart Forms、Web Dynpro、BAdI、IDoc 与 workflow。',
    'trust.credLink': '凭证配置参考',
    'trust.secLink': '安全策略',
    'trust.fullLink': '支持范围与注意事项',
    'trust.matrixLink': '覆盖率矩阵',
    'start.eyebrow': '快速开始',
    'start.title': '从零开始，<br>第一次 push。',
    'start.lede': '需要 Node.js 22.23.4+（22 LTS）或 24.22.1+（24 LTS）、开启 ADT 的 SAP 系统，以及有开发权限的用户。密码写入 OS keychain，不落项目文件。',
    'start.reqTitle': '开始之前',
    'start.req1': 'Node.js 22.23.4+ 或 24.22.1+',
    'start.req2': '已开启 ADT 的 SAP 系统',
    'start.req3': '创建 / 修改 / 激活权限',
    'start.guide': '阅读安装指南',
    'start.step1Title': '安装 CLI',
    'start.step1Desc': '一个全局包。唯一运行时要求是 Node.js 22 LTS 或 24 LTS。',
    'start.step2Title': '连接 profile',
    'start.step2Desc': '密码存入 OS keychain；TLS 信任按 profile 管理，可用 <code>--ca</code> 导入 CA。',
    'start.step3Title': '部署内置服务',
    'start.step3Desc': '源对象只靠 ADT 就能用；DDIC、数据和运行时命令需要 ICF 服务。',
    'start.step4Title': '跑第一轮循环',
    'start.step4Desc': '拉取对象、改文件、推回去。没有打开的传输请求？用 <code>abap transport create</code> 现建一个。',
    'cta.eyebrow': '准备好了就开始',
    'cta.title': '像写代码一样<br>交付 ABAP。',
    'cta.lede': '装一次，指向你的系统，让循环跑起来。',
    'cta.copy': '复制安装命令',
    'cta.docs': '浏览文档',
    'footer.tagline': '为 ABAP 而生的 vibe coding。拉取、编辑、推送、运行——在终端里，或者交给 agent。',
    'footer.node': 'Node 22/24 LTS',
    'footer.product': '产品',
    'footer.releases': '版本',
    'footer.reference': '参考',
    'footer.gettingStarted': '快速开始',
    'footer.commands': '命令',
    'footer.types': '对象类型',
    'footer.architecture': '架构',
    'footer.trust': '安全与限制',
    'footer.community': '社区',
    'footer.issues': 'Issues',
    'footer.contributing': '参与贡献',
    'footer.security': '安全',
    'footer.license': '许可证',
    'footer.notAffiliated': '与 SAP SE 无隶属关系。SAP 和 ABAP 是 SAP SE 的商标。',
    'footer.top': '回到顶部',
  };

  const UI = {
    en: {
      categories: { source: 'Source code', cds: 'CDS & RAP', ddic: 'DDIC', services: 'Services & UI', jobs: 'ATC & jobs', security: 'Security', aff: 'AFF basis' },
      all: 'All',
      matrixCount: (shown, total) => `${shown} of ${total} types`,
      searchPlaceholder: 'Search types…',
      commandSearchPlaceholder: 'Search commands or flags…',
      commandSearchAria: 'Search commands',
      commandCount: (shown) => `${shown} command${shown === 1 ? '' : 's'}`,
      commandSearchCount: (shown, total) => `${shown} of ${total} commands`,
      commandSearchTitle: 'Search results',
      commandSearchHint: (query) => `Matches for “${query}” across all commands.`,
      commandCopy: 'Copy command',
      commandCopyExample: 'Copy example command',
      commandShowDetails: 'Show flags and examples',
      commandHideDetails: 'Hide flags and examples',
      commandUsage: 'usage',
      commandFlags: 'flags',
      commandExamples: 'examples',
      commandRequired: 'required',
      yes: 'Supported',
      no: 'Not supported',
      file: 'Requires --file',
      rf: 'RF applications only',
      tmp: 'Local packages only',
      caps: { create: 'Create', pull: 'Pull', push: 'Push', delete: 'Delete' },
      copied: 'Copied to clipboard',
      copyFailed: 'Copy failed — select the text manually',
      openMenu: 'Open menu',
      closeMenu: 'Close menu',
      groups: {
        setup: { label: 'Setup & connect', hint: 'Profiles, diagnostics and the bundled service.' },
        source: { label: 'Source workflow', hint: 'Pull, edit, check, push, create and delete.' },
        explore: { label: 'Read & explore', hint: 'Search, metadata, table data, dumps and impact.' },
        run: { label: 'Run & verify', hint: 'Execute classes and reports, run ABAP Unit.' },
        ship: { label: 'Ship & operate', hint: 'Transports, publishing, MIME and AFF validation.' },
      },
    },
    zh: {
      categories: { source: '源代码', cds: 'CDS 与 RAP', ddic: 'DDIC', services: '服务与 UI', jobs: 'ATC 与作业', security: '安全', aff: 'AFF 基础' },
      all: '全部',
      matrixCount: (shown, total) => `${shown} / ${total} 种类型`,
      searchPlaceholder: '搜索类型…',
      commandSearchPlaceholder: '搜索命令或参数…',
      commandSearchAria: '搜索命令',
      commandCount: (shown) => `${shown} 个命令`,
      commandSearchCount: (shown, total) => `${shown} / ${total} 个命令`,
      commandSearchTitle: '搜索结果',
      commandSearchHint: (query) => `全部命令中匹配「${query}」的结果。`,
      commandCopy: '复制命令',
      commandCopyExample: '复制示例命令',
      commandShowDetails: '展开参数与示例',
      commandHideDetails: '收起参数与示例',
      commandUsage: '用法',
      commandFlags: '参数',
      commandExamples: '示例',
      commandRequired: '必填',
      yes: '支持',
      no: '不支持',
      file: '需要 --file',
      rf: '仅 RF 应用',
      tmp: '仅本地包',
      caps: { create: '创建', pull: '拉取', push: '推送', delete: '删除' },
      copied: '已复制到剪贴板',
      copyFailed: '复制失败，请手动选择文本',
      openMenu: '打开菜单',
      closeMenu: '关闭菜单',
      groups: {
        setup: { label: '安装与连接', hint: 'Profile、诊断和内置服务。' },
        source: { label: '源码工作流', hint: '拉取、编辑、检查、推送、创建与删除。' },
        explore: { label: '只读探索', hint: '搜索、元数据、表数据、dump 和影响面。' },
        run: { label: '运行与验证', hint: '执行类、报表和 ABAP Unit。' },
        ship: { label: '交付与运维', hint: '传输请求、发布、MIME 和 AFF 校验。' },
      },
    },
  };

  const COMMANDS = [
    { group: 'setup', name: 'init', en: 'Bind this workspace to a profile, set defaults and install agent context.', zh: '把当前工作区绑定到 profile，设置默认值并安装 agent 上下文。' },
    { group: 'setup', name: 'profile', en: 'Add, test, export and import profiles; passwords stay in the OS keychain.', zh: '新增、测试、导出和导入 profile；密码保存在 OS keychain。' },
    { group: 'setup', name: 'doctor', en: 'Diagnose environment and configuration offline; --fix applies safe fixes.', zh: '离线诊断环境与配置；--fix 应用安全修复。' },
    { group: 'setup', name: 'session', en: 'Inspect the cookie jar for the active profile.', zh: '查看当前 profile 的会话 cookie。' },
    { group: 'setup', name: 'deploy', en: 'Install or inspect the bundled ICF service; --dev installs the development tree.', zh: '安装或检查内置 ICF 服务；--dev 安装开发形态。' },
    { group: 'setup', name: 'whoami', en: 'Ask SAP who you really are — user, system, client and release.', zh: '由 SAP 返回真实登录身份：用户、系统、客户端与版本。' },
    { group: 'setup', name: 'pack', en: 'Install optional local skill packs and track them in .abap/packs.json.', zh: '安装可选的本地技能包并记录到 .abap/packs.json。' },
    { group: 'setup', name: 'mcp', en: 'Serve 19 curated tools to any MCP host over stdio (read-only by default).', zh: '通过 stdio 向任意 MCP 宿主暴露 19 个精选工具（默认只读）。' },
    { group: 'source', name: 'pull', en: 'Download an object, package or transport into flat AFF files.', zh: '把对象、包或传输请求下载为扁平 AFF 文件。' },
    { group: 'source', name: 'push', en: 'Lock, write, activate and unlock; resolves the transport per object.', zh: '加锁、写入、激活、解锁；按对象解析传输请求。' },
    { group: 'source', name: 'check', en: 'Syntax, local content or ATC before you write.', zh: '写入前做语法、本地内容或 ATC 检查。' },
    { group: 'source', name: 'atc', en: "Read one ATC finding's ADT documentation on demand.", zh: '按需读取单条 ATC finding 的 ADT 说明文档。' },
    { group: 'source', name: 'project', en: 'Deterministic quality gate: content, syntax, ATC and ABAP Unit.', zh: '确定性质量门禁：content、syntax、ATC 与 ABAP Unit。' },
    { group: 'source', name: 'diff', en: 'Read-only local ↔ SAP comparison.', zh: '只读比较本地与 SAP。' },
    { group: 'source', name: 'status', en: 'See which local objects differ from SAP.', zh: '查看哪些本地对象与 SAP 不一致。' },
    { group: 'source', name: 'create', en: 'Create and activate source or data-driven objects; local drafts off SAP.', zh: '创建并激活源对象或数据驱动对象；可离线生成本地草稿。' },
    { group: 'source', name: 'activate', en: 'Repair stale activation for an object.', zh: '修复对象遗留的未激活项。' },
    { group: 'source', name: 'delete', en: 'Lock, delete and unlock with the usual transport rules.', zh: '加锁、删除、解锁，沿用传输规则。' },
    { group: 'explore', name: 'search', en: 'Search objects by name pattern, package, exact match or fuzzy.', zh: '按名称模式、包、精确或模糊匹配搜索对象。' },
    { group: 'explore', name: 'inspect', en: 'Read metadata, structure, includes, locks and activation state.', zh: '读取元数据、结构、包含、锁和激活状态。' },
    { group: 'explore', name: 'where-used', en: 'Direct references for impact analysis.', zh: '查询直接引用，用于影响面分析。' },
    { group: 'explore', name: 'list', en: 'List the objects in a package.', zh: '列出某个包里的对象。' },
    { group: 'explore', name: 'tcode', en: 'Resolve a transaction code to its entry program and screen.', zh: '把事务码解析成入口程序和屏幕。' },
    { group: 'explore', name: 'dumps', en: 'List recent ST22 runtime dumps.', zh: '列出最近的 ST22 运行时 dump。' },
    { group: 'explore', name: 'traces', en: 'Read ABAP Profiler (SAT) runs, statements and DB accesses.', zh: '只读 ABAP Profiler（SAT）运行、语句与 DB 访问。' },
    { group: 'explore', name: 'screens', en: 'List Dynpro screens and titles, with optional field/flow detail.', zh: '列出 Dynpro 屏幕与标题，可读取字段与流逻辑。' },
    { group: 'explore', name: 'analyze', en: 'Offline source facts with line evidence: calls, tables, authorities.', zh: '离线源码事实（带行号证据）：调用、表、权限检查。' },
    { group: 'explore', name: 'select', en: 'Read-only table query — the SE16N equivalent.', zh: '只读表查询，等价于 SE16N。' },
    { group: 'explore', name: 'fields', en: 'List table or view fields, or reverse-look-up a field name.', zh: '列出表 / 视图字段，或按字段名反查。' },
    { group: 'explore', name: 'types', en: 'Print the CLI type ↔ TADIR / DDIC mapping, offline.', zh: '离线打印 CLI 类型 ↔ TADIR / DDIC 映射。' },
    { group: 'run', name: 'run', en: 'Execute a class via classrun or a public static method.', zh: '通过 classrun 或 PUBLIC STATIC 方法执行类。' },
    { group: 'run', name: 'run-report', en: 'Run an activated report and return its list output.', zh: '运行已激活报表并返回列表输出。' },
    { group: 'run', name: 'test', en: 'Run ABAP Unit tests and report failures.', zh: '运行 ABAP Unit 测试并汇报失败项。' },
    { group: 'ship', name: 'transport', en: 'List, create, show, resolve and assign transport requests.', zh: '列出、创建、查看、解析和分配传输请求。' },
    { group: 'ship', name: 'publish', en: 'Publish the local OData endpoint of a service binding.', zh: '发布 service binding 的本地 OData 端点。' },
    { group: 'ship', name: 'unpublish', en: 'Unpublish that OData endpoint.', zh: '取消发布该 OData 端点。' },
    { group: 'ship', name: 'mime', en: 'Create, delete or push MIME repository folders and files.', zh: '创建、删除或推送 MIME 仓库目录与文件。' },
    { group: 'ship', name: 'validate:aff', en: 'Validate AFF JSON against the official vendored schemas.', zh: '用官方 vendored schema 校验 AFF JSON。' },
    { group: 'ship', name: 'report-stuck', en: 'Record a stuck-agent report locally for triage.', zh: '本地记录 agent 卡住报告，供后续排查。' },
  ];

  let lang = 'en';
  const originals = new Map();

  function captureOriginals() {
    $$('[data-i18n], [data-i18n-html]').forEach((el) => {
      const html = el.hasAttribute('data-i18n-html');
      const key = el.getAttribute(html ? 'data-i18n-html' : 'data-i18n');
      originals.set(el, { key, html, en: html ? el.innerHTML : el.textContent });
    });
  }

  function readStoredLang() {
    try {
      const queryLang = new URLSearchParams(window.location.search).get('lang');
      if (queryLang === 'zh' || queryLang === 'en') return queryLang;
    } catch { /* URL may be unavailable */ }
    try {
      const stored = localStorage.getItem('abap-site-lang');
      if (stored === 'zh' || stored === 'en') return stored;
    } catch { /* storage may be unavailable */ }
    return navigator.language && navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  }

  function t(key) {
    return lang === 'zh' ? (ZH[key] ?? null) : null;
  }

  function applyLanguage(next) {
    lang = next;
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';

    originals.forEach((record, el) => {
      const translated = lang === 'zh' ? ZH[record.key] : null;
      if (translated != null) {
        if (record.html) el.innerHTML = translated;
        else el.textContent = translated;
      } else if (record.html) {
        el.innerHTML = record.en;
      } else {
        el.textContent = record.en;
      }
    });

    const metaTitle = lang === 'zh' ? ZH['meta.title'] : 'abap-cli — Vibe coding for ABAP';
    const metaDescription = lang === 'zh' ? ZH['meta.description'] : 'Pull SAP objects into your editor, edit them anywhere, and push back with locks, activation and transports handled. 52 object types, one CLI contract, agent-ready.';
    document.title = metaTitle;
    const description = $('meta[name="description"]');
    if (description) description.setAttribute('content', metaDescription);

    const label = $('#lang-label');
    if (label) label.textContent = lang === 'zh' ? 'EN' : '中文';
    const toggle = $('#lang-toggle');
    if (toggle) toggle.setAttribute('aria-label', lang === 'zh' ? 'Switch to English' : 'Switch to Chinese');
    const menu = $('#menu-btn');
    if (menu) menu.setAttribute('aria-label', menu.getAttribute('aria-expanded') === 'true' ? UI[lang].closeMenu : UI[lang].openMenu);

    const search = $('#type-search');
    if (search) search.placeholder = UI[lang].searchPlaceholder;
    const commandSearch = $('#command-search');
    if (commandSearch) {
      commandSearch.placeholder = UI[lang].commandSearchPlaceholder;
      commandSearch.setAttribute('aria-label', UI[lang].commandSearchAria);
    }

    updateStatValues();
    renderCategories();
    renderMatrix();
    renderCommands();
    syncReelControls();
    try { localStorage.setItem('abap-site-lang', lang); } catch { /* ignore */ }
  }

  /* ---------------------------------------------------------------- stats */
  function updateStatValues() {
    $$('[data-stat="total"]').forEach((el) => { el.textContent = String(STATS.total); });
    $$('[data-count]').forEach((el) => { el.textContent = el.dataset.count; });
  }

  function animateCount(el) {
    const target = Number(el.dataset.count || 0);
    if (!Number.isFinite(target) || target <= 0) { el.textContent = String(target); return; }
    if (reduceMotion) { el.textContent = String(target); return; }
    const duration = 1100;
    const start = performance.now();
    const tick = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = String(Math.round(target * eased));
      if (progress < 1) requestAnimationFrame(tick);
      else el.textContent = String(target);
    };
    requestAnimationFrame(tick);
  }

  /* ---------------------------------------------------------------- terminal */
  const SCENES = {
    cli: [
      { type: 'prompt', text: 'abap pull ZCL_MY_CLASS' },
      { type: 'ok', text: 'Pulled ZCL_MY_CLASS (CLAS):\n  src/zcl_my_class.clas.json\n  src/zcl_my_class.clas.abap' },
      { type: 'dim', text: '# edit src/zcl_my_class.clas.abap in your editor' },
      { type: 'prompt', text: 'abap push src/zcl_my_class.clas.abap --tr DEVK900001 --yes' },
      { type: 'ok', text: 'Pushed 1 file(s):\n  src/zcl_my_class.clas.abap → activated (DEVK900001)' },
    ],
    agent: [
      { type: 'agent', text: '▌ agent  Refactor ZCL_MY_CLASS to use CL_JSON' },
      { type: 'prompt', text: 'abap pull ZCL_MY_CLASS' },
      { type: 'ok', text: 'Pulled ZCL_MY_CLASS (CLAS):\n  src/zcl_my_class.clas.abap' },
      { type: 'prompt', text: 'abap push src/zcl_my_class.clas.abap --tr DEVK900001 --yes' },
      { type: 'error', text: 'Error [NO_TRANSPORT]: No open transport request found for package ZDEV\n  Try: abap transport create "Feature work" --yes' },
      { type: 'prompt', text: 'abap transport create "Feature work" --yes' },
      { type: 'ok', text: 'Created transport request DEVK900123 ($TMP)' },
      { type: 'prompt', text: 'abap push src/zcl_my_class.clas.abap --tr DEVK900123 --yes' },
      { type: 'ok', text: 'Pushed 1 file(s):\n  src/zcl_my_class.clas.abap → activated (DEVK900123)' },
    ],
  };

  let activeScene = 'cli';
  let terminalRun = 0;
  let terminalVisible = true;

  function terminalLine(type, text) {
    const line = document.createElement('div');
    line.className = `t-line t-${type}`;
    if (type === 'prompt') {
      const prompt = document.createElement('span');
      prompt.className = 't-prompt';
      prompt.textContent = '$ ';
      const command = document.createElement('span');
      command.className = 't-cmd';
      line.append(prompt, command);
      return { line, textNode: command };
    }
    const span = document.createElement('span');
    line.append(span);
    return { line, textNode: span };
  }

  async function playTerminal(sceneName) {
    const body = $('#terminal-body');
    if (!body) return;
    const run = ++terminalRun;
    const lines = SCENES[sceneName] || SCENES.cli;
    body.innerHTML = '';

    for (const item of lines) {
      if (run !== terminalRun) return;
      const { line, textNode } = terminalLine(item.type, item.text);
      body.append(line);

      if (reduceMotion) {
        textNode.textContent = item.text;
        continue;
      }

      const cursor = document.createElement('span');
      cursor.className = 't-cursor';
      line.append(cursor);
      for (const char of item.text) {
        if (run !== terminalRun) return;
        textNode.textContent += char;
        await wait(item.type === 'prompt' ? 13 : 4);
      }
      cursor.remove();
      await wait(item.type === 'prompt' ? 140 : 240);
    }

    if (reduceMotion || run !== terminalRun) return;
    await wait(5200);
    if (run === terminalRun && terminalVisible) playTerminal(activeScene);
  }

  function setTerminalTab(name) {
    activeScene = name;
    $$('.term-tab').forEach((tab) => {
      const active = tab.dataset.term === name;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    playTerminal(name);
  }

  /* ---------------------------------------------------------------- i18n renderers */
  function categoryLabel(id) {
    return UI[lang].categories[id] || id;
  }

  function renderCategories() {
    const host = $('#category-filter');
    if (!host) return;
    const buttons = [`<button type="button" class="${matrixState.category === 'all' ? 'active' : ''}" data-category="all">${UI[lang].all}</button>`];
    for (const category of CATEGORIES) {
      const active = matrixState.category === category.id ? ' active' : '';
      buttons.push(`<button type="button" class="${active.trim()}" data-category="${esc(category.id)}">${esc(categoryLabel(category.id))}</button>`);
    }
    host.innerHTML = buttons.join('');
  }

  /* ---------------------------------------------------------------- matrix */
  const matrixState = { category: 'all', channel: 'all', capability: 'all', query: '' };

  function capCell(row, kind) {
    const yes = kind === 'pull' ? row.pull : kind === 'push' ? row.push : false;
    if (kind === 'create') {
      if (row.create === 'direct') return `<span class="cap cap-yes" title="${esc(UI[lang].yes)}">✓</span>`;
      if (row.create === 'file') return `<span class="cap-file" title="${esc(UI[lang].file)}">file</span>`;
      if (row.create === 'rf') return `<span class="cap-rf" title="${esc(UI[lang].rf)}">RF</span>`;
      return `<span class="cap-no" title="${esc(UI[lang].no)}">—</span>`;
    }
    if (kind === 'delete') {
      if (row.delete === 'direct') return `<span class="cap cap-yes" title="${esc(UI[lang].yes)}">✓</span>`;
      if (row.delete === 'tmp') return `<span class="cap-tmp" title="${esc(UI[lang].tmp)}">$TMP</span>`;
      return `<span class="cap-no" title="${esc(UI[lang].no)}">—</span>`;
    }
    if (yes) return `<span class="cap cap-yes" title="${esc(UI[lang].yes)}">✓</span>`;
    return `<span class="cap-no" title="${esc(UI[lang].no)}">—</span>`;
  }

  function capValue(row, kind) {
    if (kind === 'create') {
      if (row.create === 'direct') return '✓';
      if (row.create === 'file') return 'file';
      if (row.create === 'rf') return 'RF';
      return '—';
    }
    if (kind === 'delete') {
      if (row.delete === 'direct') return '✓';
      if (row.delete === 'tmp') return '$TMP';
      return '—';
    }
    return kind === 'pull' ? (row.pull ? '✓' : '—') : (row.push ? '✓' : '—');
  }

  function capClass(row, kind) {
    if (kind === 'create') {
      if (row.create === 'direct') return 'cap-yes';
      if (row.create === 'file' || row.create === 'rf') return 'cap-file';
      return 'cap-no';
    }
    if (kind === 'delete') {
      if (row.delete === 'direct') return 'cap-yes';
      if (row.delete === 'tmp') return 'cap-tmp';
      return 'cap-no';
    }
    const yes = kind === 'pull' ? row.pull : row.push;
    return yes ? 'cap-yes' : 'cap-no';
  }

  function channelLabel(channel) {
    return channel === 'adt' ? 'ADT' : channel === 'icf' ? 'ICF' : 'AUTO';
  }

  function matchesCapability(row) {
    const capability = matrixState.capability;
    if (capability === 'create') return row.create !== 'none';
    if (capability === 'push') return row.push;
    if (capability === 'delete') return row.delete !== 'none';
    if (capability === 'readonly') return !row.push && row.create === 'none' && row.delete === 'none';
    return true;
  }

  function filteredRows() {
    const query = matrixState.query.trim().toLowerCase();
    return DATA.filter((row) => {
      if (matrixState.category !== 'all' && row.category !== matrixState.category) return false;
      if (matrixState.channel !== 'all' && row.channel !== matrixState.channel) return false;
      if (!matchesCapability(row)) return false;
      if (!query) return true;
      const haystack = `${row.code} ${row.name} ${row.artifacts} ${categoryLabel(row.category)}`.toLowerCase();
      return haystack.includes(query);
    });
  }

  function renderMatrix() {
    const body = $('#type-rows');
    if (!body) return;
    const rows = filteredRows();
    const count = $('#matrix-count');
    if (count) count.textContent = UI[lang].matrixCount(rows.length, DATA.length);

    const cardHost = $('#type-cards');
    if (rows.length === 0) {
      body.innerHTML = '';
      if (cardHost) cardHost.innerHTML = '';
      const empty = $('#matrix-empty');
      if (empty) empty.hidden = false;
      return;
    }
    const empty = $('#matrix-empty');
    if (empty) empty.hidden = true;

    if (cardHost) {
      cardHost.innerHTML = rows.map((row) => `
        <article class="type-card">
          <div class="type-card-top">
            <span class="type-code">${esc(row.code)}</span>
            <span class="channel-badge ${esc(row.channel)}">${channelLabel(row.channel)}</span>
          </div>
          <h4>${esc(row.name)}</h4>
          <p class="type-card-cat">${esc(categoryLabel(row.category))}</p>
          <div class="type-card-caps">
            ${['create', 'pull', 'push', 'delete'].map((kind) => `<span><small>${esc(UI[lang].caps[kind])}</small><b class="${capClass(row, kind)}">${esc(capValue(row, kind))}</b></span>`).join('')}
          </div>
          <code class="type-card-artifacts">${esc(row.artifacts)}</code>
        </article>
      `).join('');
    }

    body.innerHTML = rows.map((row, index) => `
      <tr style="--i:${index}">
        <td><span class="type-code">${esc(row.code)}</span></td>
        <td>
          <div class="type-name">${esc(row.name)}<span class="type-category">${esc(categoryLabel(row.category))}</span></div>
        </td>
        <td class="cap-col">${capCell(row, 'create')}</td>
        <td class="cap-col">${capCell(row, 'pull')}</td>
        <td class="cap-col">${capCell(row, 'push')}</td>
        <td class="cap-col">${capCell(row, 'delete')}</td>
        <td><span class="channel-badge ${esc(row.channel)}">${channelLabel(row.channel)}</span></td>
        <td class="artifacts-cell"><code title="${esc(row.artifacts)}">${esc(row.artifacts)}</code></td>
      </tr>
    `).join('');
  }

  function wireMatrix() {
    const search = $('#type-search');
    if (search) {
      search.addEventListener('input', () => {
        matrixState.query = search.value;
        renderMatrix();
      });
    }

    const channel = $('#channel-filter');
    if (channel) {
      channel.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-channel]');
        if (!button) return;
        matrixState.channel = button.dataset.channel;
        $$('button', channel).forEach((item) => item.classList.toggle('active', item === button));
        renderMatrix();
      });
    }

    const categories = $('#category-filter');
    if (categories) {
      categories.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-category]');
        if (!button) return;
        matrixState.category = button.dataset.category;
        $$('button', categories).forEach((item) => item.classList.toggle('active', item === button));
        renderMatrix();
      });
    }

    const capability = $('#cap-filter');
    if (capability) {
      capability.addEventListener('change', () => {
        matrixState.capability = capability.value;
        renderMatrix();
      });
    }

    const reset = $('#matrix-reset');
    if (reset) {
      reset.addEventListener('click', () => {
        matrixState.category = 'all';
        matrixState.channel = 'all';
        matrixState.capability = 'all';
        matrixState.query = '';
        if (search) search.value = '';
        if (capability) capability.value = 'all';
        $$('button', categories).forEach((item) => item.classList.toggle('active', item.dataset.category === 'all'));
        $$('button', channel).forEach((item) => item.classList.toggle('active', item.dataset.channel === 'all'));
        renderMatrix();
      });
    }
  }

  /* ---------------------------------------------------------------- commands */
  const COMMAND_GROUPS = ['setup', 'source', 'explore', 'run', 'ship'];
  let activeGroup = 'setup';
  let commandQuery = '';
  const expandedCommands = new Set();

  function commandSchema(command) {
    return COMMAND_SCHEMAS[command.name] || {};
  }

  function commandHaystack(command) {
    const schema = commandSchema(command);
    const optionText = (schema.options || []).map((option) => `${option.name} ${option.description || ''}`).join(' ');
    const exampleText = (schema.examples || []).map((example) => `${example.command} ${example.description || ''}`).join(' ');
    return [
      command.name,
      `abap ${command.name}`,
      command.en,
      command.zh,
      command.group,
      schema.description || '',
      schema.usage || '',
      optionText,
      exampleText,
    ].join(' ').toLowerCase();
  }

  function filteredCommands() {
    const query = commandQuery.trim().toLowerCase();
    if (query) return COMMANDS.filter((command) => commandHaystack(command).includes(query));
    return COMMANDS.filter((command) => command.group === activeGroup);
  }

  function commandOptionMarkup(schema) {
    return (schema.options || []).map((option) => `
      <li>
        <div class="command-option-name">
          <code>${esc(option.name)}</code>
          ${option.required ? `<span class="option-required">${esc(UI[lang].commandRequired)}</span>` : ''}
        </div>
        <p>${esc(option.description || '')}</p>
      </li>
    `).join('');
  }

  function commandExampleMarkup(schema) {
    return (schema.examples || []).map((example) => `
      <li>
        <div class="command-example-copy">
          ${example.description ? `<span>${esc(example.description)}</span>` : ''}
          <code>${esc(example.command)}</code>
        </div>
        <button class="command-icon-btn" type="button" data-copy="${esc(example.command)}" aria-label="${esc(UI[lang].commandCopyExample)}" title="${esc(UI[lang].commandCopyExample)}">
          <svg class="icon icon-xs" aria-hidden="true"><use href="#i-copy"/></svg>
        </button>
      </li>
    `).join('');
  }

  function commandDetailMarkup(command) {
    const schema = commandSchema(command);
    const options = schema.options || [];
    const examples = schema.examples || [];
    return `
      <div class="command-detail" id="command-detail-${esc(command.name)}">
        <div class="command-usage">
          <span class="detail-label">${esc(UI[lang].commandUsage)}</span>
          <code>${esc(schema.usage || `abap ${command.name}`)}</code>
        </div>
        ${options.length ? `
          <div class="command-detail-section">
            <span class="detail-label">${esc(UI[lang].commandFlags)} <i>${options.length}</i></span>
            <ul class="command-option-list">${commandOptionMarkup(schema)}</ul>
          </div>
        ` : ''}
        ${examples.length ? `
          <div class="command-detail-section">
            <span class="detail-label">${esc(UI[lang].commandExamples)}</span>
            <ul class="command-example-list">${commandExampleMarkup(schema)}</ul>
          </div>
        ` : ''}
      </div>
    `;
  }

  function renderCommands() {
    const tabs = $('#command-tabs');
    const grid = $('#command-grid');
    if (!tabs || !grid) return;
    const query = commandQuery.trim();
    const list = filteredCommands();
    tabs.innerHTML = COMMAND_GROUPS.map((group) => {
      const count = COMMANDS.filter((command) => command.group === group).length;
      const active = !query && group === activeGroup;
      return `<button class="command-tab${active ? ' active' : ''}" type="button" role="tab" aria-selected="${active}" data-group="${group}">${esc(UI[lang].groups[group].label)}<span class="tab-count">${count}</span></button>`;
    }).join('');

    const title = $('#command-group-title');
    const hint = $('#command-group-hint');
    if (title) title.textContent = query ? UI[lang].commandSearchTitle : UI[lang].groups[activeGroup].label;
    if (hint) hint.textContent = query ? UI[lang].commandSearchHint(query) : UI[lang].groups[activeGroup].hint;

    const count = $('#command-count');
    if (count) count.textContent = query ? UI[lang].commandSearchCount(list.length, COMMANDS.length) : UI[lang].commandCount(list.length);

    const empty = $('#command-empty');
    if (empty) empty.hidden = list.length > 0;
    if (list.length === 0) {
      grid.innerHTML = '';
      return;
    }

    grid.innerHTML = list.map((command) => {
      const schema = commandSchema(command);
      const options = schema.options || [];
      const expanded = expandedCommands.has(command.name);
      const flags = options.slice(0, 4).map((option) => `<code>${esc(option.name)}</code>`).join('');
      const more = options.length > 4 ? `<span class="command-flag-more">+${options.length - 4}</span>` : '';
      const hasDetail = options.length > 0 || (schema.examples || []).length > 0;
      const detailLabel = expanded ? UI[lang].commandHideDetails : UI[lang].commandShowDetails;
      return `
        <article class="command-card${expanded ? ' is-expanded' : ''}" data-command="${esc(command.name)}">
          <div class="command-card-head">
            <div class="command-name"><span class="dollar">$</span> abap ${esc(command.name)}</div>
            <div class="command-card-actions">
              <button class="command-icon-btn" type="button" data-copy="abap ${esc(command.name)}" aria-label="${esc(UI[lang].commandCopy)}" title="${esc(UI[lang].commandCopy)}">
                <svg class="icon icon-xs" aria-hidden="true"><use href="#i-copy"/></svg>
              </button>
              ${hasDetail ? `<button class="command-icon-btn command-toggle" type="button" data-command-toggle="${esc(command.name)}" aria-expanded="${expanded}" aria-controls="command-detail-${esc(command.name)}" aria-label="${esc(detailLabel)}" title="${esc(detailLabel)}">
                <svg class="icon icon-xs" aria-hidden="true"><use href="#i-chevron"/></svg>
              </button>` : ''}
            </div>
          </div>
          <p>${esc(lang === 'zh' ? command.zh : command.en)}</p>
          ${options.length ? `<div class="command-flags">${flags}${more}</div>` : ''}
          ${expanded && hasDetail ? commandDetailMarkup(command) : ''}
        </article>
      `;
    }).join('');
  }

  function setCommandQuery(value) {
    commandQuery = value;
    renderCommands();
  }

  function focusCommandFromHash() {
    const match = window.location.hash.match(/^#commands\/(.+)$/);
    if (!match) return false;
    let name = match[1];
    try { name = decodeURIComponent(name); } catch { /* keep raw */ }
    const command = COMMANDS.find((item) => item.name === name);
    if (!command) return false;
    activeGroup = command.group;
    commandQuery = '';
    const search = $('#command-search');
    if (search) search.value = '';
    expandedCommands.add(command.name);
    renderCommands();
    requestAnimationFrame(() => {
      const card = document.querySelector(`.command-card[data-command="${CSS.escape(command.name)}"]`);
      if (card) card.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
    });
    return true;
  }

  function wireCommands() {
    const tabs = $('#command-tabs');
    const search = $('#command-search');
    if (!tabs) return;
    tabs.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-group]');
      if (!button) return;
      activeGroup = button.dataset.group;
      commandQuery = '';
      if (search) search.value = '';
      renderCommands();
    });
    tabs.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const index = COMMAND_GROUPS.indexOf(activeGroup);
      const next = event.key === 'ArrowRight' ? (index + 1) % COMMAND_GROUPS.length : (index - 1 + COMMAND_GROUPS.length) % COMMAND_GROUPS.length;
      activeGroup = COMMAND_GROUPS[next];
      commandQuery = '';
      if (search) search.value = '';
      renderCommands();
      const focusTarget = tabs.querySelector(`button[data-group="${activeGroup}"]`);
      if (focusTarget) focusTarget.focus();
    });
    search?.addEventListener('input', () => setCommandQuery(search.value));
    search?.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      search.value = '';
      setCommandQuery('');
    });
    $('#command-reset')?.addEventListener('click', () => {
      if (search) {
        search.value = '';
        search.focus();
      }
      setCommandQuery('');
    });
    $('#command-grid')?.addEventListener('click', (event) => {
      const toggle = event.target.closest('[data-command-toggle]');
      if (!toggle) return;
      const name = toggle.dataset.commandToggle;
      if (expandedCommands.has(name)) expandedCommands.delete(name);
      else expandedCommands.add(name);
      renderCommands();
      const nextButton = $$('.command-toggle').find((button) => button.dataset.commandToggle === name);
      if (nextButton) nextButton.focus();
      try {
        const url = new URL(window.location.href);
        url.hash = expandedCommands.has(name) ? `commands/${encodeURIComponent(name)}` : 'commands';
        window.history.replaceState(null, '', url.toString());
      } catch { /* ignore */ }
    });
    window.addEventListener('hashchange', focusCommandFromHash);
  }


  /* ---------------------------------------------------------------- copy */
  let toastTimer = null;

  function showToast(message) {
    const toast = $('#toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2200);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.append(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        return ok;
      } catch {
        return false;
      }
    }
  }

  async function handleCopy(text, trigger) {
    const ok = await copyText(text);
    showToast(ok ? UI[lang].copied : UI[lang].copyFailed);
    if (!ok) return;
    if (trigger) {
      trigger.classList.add('copied');
      setTimeout(() => trigger.classList.remove('copied'), 1400);
    }
  }

  function wireCopy() {
    document.addEventListener('click', (event) => {
      const withText = event.target.closest('[data-copy]');
      if (withText) {
        handleCopy(withText.getAttribute('data-copy'), withText);
        return;
      }
      const target = event.target.closest('[data-copy-target]');
      if (target) {
        const id = target.getAttribute('data-copy-target');
        const panel = document.getElementById(id);
        if (panel) handleCopy(panel.textContent, target);
        return;
      }
      const copyButton = event.target.closest('.copy-btn');
      if (copyButton) {
        const code = copyButton.parentElement.querySelector('code');
        if (code) handleCopy(code.textContent, copyButton);
      }
    });
  }

  /* ---------------------------------------------------------------- agent code tabs */
  function setAgentCode(name) {
    $$('.code-tab').forEach((tab) => {
      const active = tab.dataset.code === name;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    $$('[data-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.panel !== name;
    });
  }

  function wireAgentCode() {
    $$('.code-tab').forEach((tab) => {
      tab.addEventListener('click', () => setAgentCode(tab.dataset.code));
    });
    const copy = $('.copy-code');
    if (copy) {
      copy.addEventListener('click', () => {
        const panel = $$('[data-panel]').find((item) => !item.hidden);
        if (panel) handleCopy(panel.textContent, copy);
      });
    }
  }

  /* ---------------------------------------------------------------- feature reel */
  const REEL_MS = 6500;
  const reel = {
    root: null,
    tabs: [],
    scenes: [],
    copies: [],
    index: 0,
    userPaused: false,
    visible: false,
    remaining: REEL_MS,
    startedAt: 0,
    timer: null,
    running: false,
  };

  function updateReelDom() {
    const current = reel.tabs[reel.index]?.dataset.reel;
    reel.tabs.forEach((tab, index) => {
      const active = index === reel.index;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    reel.scenes.forEach((scene) => {
      const active = scene.dataset.reelScene === current;
      scene.classList.toggle('is-active', active);
      scene.hidden = !active;
    });
    reel.copies.forEach((panel) => {
      const active = panel.dataset.reelCopy === current;
      panel.classList.toggle('is-active', active);
      panel.hidden = !active;
    });
  }

  function restartReelProgress() {
    const bar = $('#reel-progress');
    if (!bar) return;
    bar.classList.remove('run');
    void bar.offsetWidth;
    bar.classList.add('run');
  }

  function stopReelTimer() {
    if (reel.running) {
      reel.remaining = Math.max(0, reel.remaining - (performance.now() - reel.startedAt));
      window.clearTimeout(reel.timer);
      reel.timer = null;
      reel.running = false;
    }
    if (reel.root) reel.root.classList.add('is-paused');
  }

  function startReelTimer() {
    const root = reel.root;
    if (!root) return;
    if (reduceMotion || reel.userPaused || !reel.visible) {
      root.classList.add('is-paused');
      return;
    }
    if (reel.running) return;
    if (reel.remaining <= 0) reel.remaining = REEL_MS;
    reel.running = true;
    root.classList.remove('is-paused');
    reel.startedAt = performance.now();
    reel.timer = window.setTimeout(() => {
      reel.timer = null;
      reel.running = false;
      showReel((reel.index + 1) % reel.tabs.length);
    }, reel.remaining);
  }

  function showReel(index) {
    if (!reel.tabs.length) return;
    window.clearTimeout(reel.timer);
    reel.timer = null;
    reel.running = false;
    reel.index = ((index % reel.tabs.length) + reel.tabs.length) % reel.tabs.length;
    reel.remaining = REEL_MS;
    updateReelDom();
    restartReelProgress();
    startReelTimer();
  }

  function syncReelControls() {
    const root = reel.root;
    if (!root) return;
    const label = $('#reel-pause-label');
    const button = $('#reel-pause');
    const hint = $('.reel-hint', root);
    const zh = lang === 'zh';
    const paused = zh ? ZH['reel.paused'] : 'paused';
    const playing = zh ? ZH['reel.hint'] : 'auto-playing';
    if (label) {
      label.textContent = zh
        ? (reel.userPaused ? ZH['reel.play'] : ZH['reel.pause'])
        : (reel.userPaused ? 'Play' : 'Pause');
    }
    if (button) {
      button.setAttribute('aria-label', label ? label.textContent : '');
      button.classList.toggle('is-paused', reel.userPaused);
      button.hidden = reduceMotion;
    }
    if (hint) {
      hint.textContent = reel.userPaused ? paused : playing;
      hint.hidden = reduceMotion;
    }
  }

  function initReel() {
    const root = $('#feature-reel');
    if (!root) return;
    reel.root = root;
    reel.tabs = $$('.reel-tab', root);
    reel.scenes = $$('[data-reel-scene]', root);
    reel.copies = $$('[data-reel-copy]', root);
    if (!reel.tabs.length) return;
    reel.index = Math.max(0, reel.tabs.findIndex((tab) => tab.classList.contains('active')));
    reel.remaining = REEL_MS;

    const selectTab = (index, focus) => {
      const next = (index + reel.tabs.length) % reel.tabs.length;
      reel.index = next;
      reel.remaining = REEL_MS;
      updateReelDom();
      restartReelProgress();
      if (focus) reel.tabs[next].focus();
      if (reduceMotion) return;
      window.clearTimeout(reel.timer);
      reel.timer = null;
      reel.running = false;
      startReelTimer();
    };

    reel.tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => selectTab(index, false));
      tab.addEventListener('keydown', (event) => {
        let next = null;
        if (event.key === 'ArrowRight') next = (reel.index + 1) % reel.tabs.length;
        else if (event.key === 'ArrowLeft') next = (reel.index - 1 + reel.tabs.length) % reel.tabs.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = reel.tabs.length - 1;
        if (next === null) return;
        event.preventDefault();
        selectTab(next, true);
      });
    });

    $('#reel-pause')?.addEventListener('click', () => {
      if (reduceMotion) return;
      reel.userPaused = !reel.userPaused;
      if (reel.userPaused) stopReelTimer();
      else startReelTimer();
      syncReelControls();
    });

    updateReelDom();
    restartReelProgress();
    if (reduceMotion) {
      root.classList.add('is-static');
      syncReelControls();
      return;
    }
    syncReelControls();
    root.classList.add('is-paused');

    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver((entries) => {
        const entry = entries[0];
        reel.visible = Boolean(entry && entry.isIntersecting);
        if (reel.visible) startReelTimer();
        else stopReelTimer();
      }, { threshold: 0.25 });
      observer.observe(root);
    } else {
      reel.visible = true;
      startReelTimer();
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopReelTimer();
      else if (reel.visible) startReelTimer();
    });
  }

  /* ---------------------------------------------------------------- reveal */
  function wireReveal() {
    const nodes = $$('[data-reveal]');
    if (reduceMotion || !('IntersectionObserver' in window)) {
      nodes.forEach((node) => node.classList.add('revealed'));
      $$('[data-count]').forEach(animateCount);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('revealed');
        $$('[data-count]', entry.target).forEach(animateCount);
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -36px' });
    nodes.forEach((node) => observer.observe(node));
  }

  /* ---------------------------------------------------------------- scroll */
  function wireScroll() {
    const header = $('#site-header');
    const progress = $('#scroll-progress');
    let ticking = false;
    const update = () => {
      const y = window.scrollY || document.documentElement.scrollTop;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (progress) progress.style.width = `${max > 0 ? Math.min(100, (y / max) * 100) : 0}%`;
      if (header) header.classList.toggle('scrolled', y > 14);
      ticking = false;
    };
    window.addEventListener('scroll', () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    }, { passive: true });
    update();
  }

  function wireNav() {
    const toggle = $('#menu-btn');
    const links = $('#nav-links');
    if (!toggle || !links) return;
    const close = () => {
      links.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', UI[lang].openMenu);
    };
    toggle.addEventListener('click', () => {
      const open = links.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? UI[lang].closeMenu : UI[lang].openMenu);
    });
    links.addEventListener('click', (event) => {
      if (event.target.closest('a')) close();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') close();
    });
    document.addEventListener('click', (event) => {
      if (!links.contains(event.target) && !toggle.contains(event.target)) close();
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 960) close();
    });
  }

  function wireActiveNav() {
    const links = $$('#nav-links a[href^="#"]');
    if (!links.length || !('IntersectionObserver' in window)) return;
    const map = new Map();
    links.forEach((link) => {
      const id = link.getAttribute('href').slice(1);
      const section = document.getElementById(id);
      if (section) map.set(section, link);
    });
    const visible = new Set();
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      });
      links.forEach((link) => link.classList.remove('active'));
      for (const [section, link] of map) {
        if (visible.has(section)) {
          link.classList.add('active');
          break;
        }
      }
    }, { rootMargin: '-35% 0px -55% 0px', threshold: 0 });
    map.forEach((_, section) => observer.observe(section));
  }

  function wireTerminalVisibility() {
    const terminal = $('#hero-terminal');
    if (!terminal || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      terminalVisible = Boolean(entry && entry.isIntersecting);
      if (!terminalVisible) {
        terminalRun += 1;
      } else {
        playTerminal(activeScene);
      }
    }, { threshold: 0.2 });
    observer.observe(terminal);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) terminalRun += 1;
      else if (terminalVisible) playTerminal(activeScene);
    });
  }

  function wireLoopSwap() {
    const root = $('#loop-swap');
    if (!root) return;
    const tabs = $$('.swap-tab', root);
    let autoTimer = null;
    const setMode = (mode) => {
      root.dataset.mode = mode;
      tabs.forEach((tab) => {
        const active = tab.dataset.mode === mode;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
      });
    };
    const stopAuto = () => {
      if (autoTimer) {
        window.clearTimeout(autoTimer);
        autoTimer = null;
      }
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => {
        stopAuto();
        setMode(tab.dataset.mode);
      });
      tab.addEventListener('keydown', (event) => {
        let next = null;
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;
        if (next === null) return;
        event.preventDefault();
        stopAuto();
        setMode(tabs[next].dataset.mode);
        tabs[next].focus();
      });
    });
    if (reduceMotion || !('IntersectionObserver' in window)) return;
    let played = false;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting || played) return;
        played = true;
        root.classList.add('is-resetting');
        void root.offsetWidth;
        setMode('before');
        void root.offsetWidth;
        root.classList.remove('is-resetting');
        autoTimer = window.setTimeout(() => {
          autoTimer = null;
          if (root.dataset.mode === 'before') setMode('after');
        }, 1600);
        observer.disconnect();
      });
    }, { threshold: 0.35 });
    observer.observe(root);
  }
  /* ---------------------------------------------------------------- init */
  function init() {
    captureOriginals();
    wireMatrix();
    wireCommands();
    wireCopy();
    wireAgentCode();
    wireScroll();
    wireNav();
    wireActiveNav();
    wireReveal();
    wireTerminalVisibility();
    wireLoopSwap();
    initReel();

    $$('.term-tab').forEach((tab) => {
      tab.addEventListener('click', () => setTerminalTab(tab.dataset.term));
    });

    const year = $('#year');
    if (year) year.textContent = String(new Date().getFullYear());

    const initial = readStoredLang();
    applyLanguage(initial);
    focusCommandFromHash();
    if (initial === 'en') {
      // applyLanguage resets English from the captured DOM; the initial render is already correct.
      updateStatValues();
    }

    // Only auto-play the terminal when it is on screen; otherwise play on first intersection.
    if (terminalVisible) playTerminal(activeScene);

    $('#lang-toggle')?.addEventListener('click', () => {
      const next = lang === 'zh' ? 'en' : 'zh';
      applyLanguage(next);
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('lang', next);
        window.history.replaceState(null, '', url.toString());
      } catch { /* ignore */ }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
