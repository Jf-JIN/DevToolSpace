// Rebuild the CLI catalogue from the help snapshot supplied alongside this plugin.
// Text is data: no Python or imported command is executed.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root = new URL('../', import.meta.url);
const source = await readFile(new URL('nuitka--help.txt', root), 'utf8');
const groups = {
  'Options': 'output', 'Control the inclusion of modules and packages in result': 'imports', 'Control the following into imported modules': 'imports',
  'Onefile options': 'onefile', 'Data files': 'data', 'Metadata support': 'data', 'DLL files': 'data',
  'Control the warnings to be given by Nuitka': 'reports', 'Immediate execution after compilation': 'runtime', 'Container options': 'container',
  'Compilation choices': 'compiler', 'Output choices': 'output', 'Deployment control': 'runtime', 'Environment control': 'runtime',
  'Debug features': 'debug', 'Nuitka Development features': 'debug', 'Backend C compiler choice': 'compiler', 'Cache Control': 'compiler',
  'PGO compilation choices': 'compiler', 'Tracing features': 'reports', 'General OS controls': 'runtime',
  'Windows specific controls': 'windows', 'macOS specific controls': 'macos', 'Linux specific controls': 'linux',
  'Binary Version Information': 'version', 'Installer controls': 'installer', 'Plugin control': 'plugins', 'Cross compilation': 'compiler',
};
const labels = Object.fromEntries(`
help=命令帮助
version=版本信息
mode=编译模式
python-flag=Python 运行标志
python-debug=调试版 Python
python-for-scons=SCons 使用的 Python
main=多入口文件
project=当前目录项目配置
include-package=包含整个包
include-module=包含模块
include-plugin-directory=额外代码目录
include-plugin-files=额外代码文件模式
recompile-extension-modules=重编译扩展模块
follow-imports=递归跟随导入
follow-import-to=跟随指定模块
nofollow-import-to=排除指定模块
nofollow-imports=不跟随导入
follow-stdlib=跟随标准库
onefile-tempdir-spec=单文件解压目录模板
onefile-cache-mode=单文件缓存模式
onefile-child-grace-time=子进程退出宽限时间
onefile-no-compression=禁用单文件压缩
onefile-no-dll=单文件使用可执行负载
include-package-data=包含包数据
include-data-files=包含文件映射
include-data-dir=包含目录映射
noinclude-data-files=排除数据文件
include-data-files-external=单文件外置资源
list-package-data=列出包数据
include-raw-dir=包含原始目录
include-distribution-metadata=包含发行包元数据
list-distribution-metadata=列出发行包元数据
noinclude-dlls=排除 DLL
include-windows-runtime-dlls=Windows 运行库
list-package-dlls=列出包 DLL
list-package-exe=列出包 EXE
warn-implicit-exceptions=警告隐式异常
warn-unusual-code=警告异常代码
assume-yes-for-downloads=允许编译器自动下载
update-check=版本更新检查
nowarn-mnemonic=忽略警告标识
run=编译后运行
debugger=在调试器中运行
debugger-choice=调试器选择
container=容器名称
container-command=容器内命令
container-requirements=容器依赖
container-wheels-dir=容器 Wheel 目录
container-python-version=容器 Python 版本
container-no-build=不更新容器
container-podman-path=Podman 路径
container-podman-verbose=Podman 详细输出
container-shared-path=容器共享路径
container-network=允许容器联网
container-isolated=隔离容器
container-no-isolated=允许容器访问宿主
container-privileged=特权容器
user-package-configuration-file=自定义包配置 YAML
full-compat=完全兼容 CPython
file-reference-choice=__file__ 策略
module-name-choice=模块名称策略
module-force-namespace=强制模块命名空间
output-filename=输出文件名
output-folder-name=分发目录名
output-dir=输出目录
remove-output=完成后移除构建目录
no-pyi-file=不生成 pyi
no-pyi-stubs=不运行 stubgen
deployment=部署模式
no-deployment-flag=禁用部署检查项
force-runtime-environment-variable=强制运行环境变量
debug=编译器自检
debug-self-forking=调试自启动
debug-address-sanitizer=地址消毒器
debug-thread-sanitizer=线程消毒器
no-debug-immortal-assumptions=禁用不朽对象检查
no-debug-c-warnings=禁用 C 警告检查
unstripped=保留调试符号
debug-profile-runtime=运行性能分析
trace-execution=跟踪执行行
xml=内部结构 XML
experimental=实验功能
low-memory=低内存模式
create-environment-from-report=从报告创建环境
generate-c-only=只生成 C 源码
devel-missing-code-helpers=开发：缺少代码辅助
devel-missing-trust=开发：缺少信任导入
devel-recompile-c-only=开发：只重新编译 C
devel-internal-graph=开发：优化过程图
devel-profile-compilation=开发：编译性能分析
devel-performance-counts=开发：性能计数
devel-generate-readable-code=开发：可读 C 代码
devel-data-composer-verbose=开发：数据组合详细输出
devel-no-bytecode-to-compiled-fallback=开发：禁用字节码回退
devel-pgo-warn-unknown=开发：未知 PGO 数据警告
devel-remote-debug=开发：远程调试接口
devel-show-slow-paths=开发：显示慢路径
clang=使用 Clang
mingw64=使用 MinGW64
zig=使用 Zig
msvc=MSVC 版本
jobs=并行编译任务数
reproducible=可复现构建
lto=链接时优化
static-libpython=静态链接 Python
cf-protection=控制流保护
target-arch=CPU 指令集
disable-cache=禁用缓存
clean-cache=清理缓存
force-dll-dependency-cache-update=强制刷新 DLL 缓存
pgo-c=C 级 PGO
pgo-json=PGO 数据 JSON
pgo-python-error-exit=允许 PGO 运行失败
pgo-args=PGO 运行参数
pgo-executable=PGO 启动程序
report=编译报告 XML
report-diffable=可比较的报告
report-user-provided=报告自定义字段
report-template=报告模板映射
quiet=精简输出
show-scons=显示 SCons 命令
progress-bar=进度条样式
show-progress=旧版进度输出
show-memory=内存统计
show-modules=模块统计
show-plugin-usage=显示插件使用
show-modules-output=模块统计文件
verbose=详细输出
verbose-output=详细日志文件
force-stdout-spec=标准输出目标模板
force-stderr-spec=标准错误目标模板
windows-console-mode=Windows 控制台
windows-icon-from-ico=Windows 图标文件
windows-icon-from-exe=从 EXE 复制图标
onefile-windows-splash-screen-image=Windows 单文件启动画面
windows-uac-admin=请求管理员权限
windows-uac-uiaccess=UIAccess
macos-create-app-bundle=创建 macOS 应用包
macos-app-console-mode=macOS 控制台
macos-target-arch=macOS 目标架构
macos-app-icon=macOS 应用图标
macos-signed-app-name=macOS 签名标识
macos-app-name=macOS 应用名称
macos-app-mode=macOS 应用类型
macos-prohibit-multiple-instances=macOS 禁止多实例
macos-sign-identity=macOS 签名身份
macos-sign-notarization=macOS 公证签名
macos-app-version=macOS 应用版本
macos-app-macos-min-version=macOS 最低系统版本
macos-app-category-type=macOS 应用分类
macos-app-protected-resource=macOS 受保护资源说明
macos-sign-keyring-filename=macOS 签名证书
macos-sign-keyring-password=macOS 证书密码
linux-app-icon=Linux 应用图标
linux-app-console-mode=Linux 控制台
linux-app-license=Linux 应用许可
company-name=公司名称
product-name=产品名称
file-version=文件版本
product-version=产品版本
file-description=文件说明
copyright=版权
trademarks=商标
macos-create-installer=创建 DMG 安装包
macos-installer-output=DMG 输出文件
windows-create-installer=创建 NSIS 安装包
windows-nsis-path=NSIS 路径
windows-installer-output=Windows 安装包输出
windows-installer-install-dir=默认安装目录
windows-installer-shortcuts=安装快捷方式
windows-installer-license-file=安装许可文件
windows-installer-no-user-change-install-dir=禁止修改安装目录
windows-installer-mode=安装范围
linux-create-installer=创建 AppImage
linux-installer-appimagetool-path=AppImage 工具路径
linux-installer-output=AppImage 输出
enable-plugins=启用 Nuitka 插件
disable-plugins=禁用 Nuitka 插件
user-plugin=自定义 Nuitka 插件文件
plugin-list=列出 Nuitka 插件
plugin-no-detection=禁用插件探测提示
module-parameter=模块参数
show-source-changes=显示源码变更
target=交叉编译目标
wasi-python-prefix=WASI Python 目录
win32-python-exe=Windows 32 位 Python
wasi-sdk-path=WASI SDK 目录
show-anti-bloat-changes=显示 Anti-bloat 修改
noinclude-setuptools-mode=setuptools 处理策略
noinclude-pytest-mode=pytest 处理策略
noinclude-unittest-mode=unittest 处理策略
noinclude-pydoc-mode=pydoc 处理策略
noinclude-IPython-mode=IPython 处理策略
noinclude-dask-mode=dask 处理策略
noinclude-numba-mode=numba 处理策略
noinclude-default-mode=默认 Anti-bloat 策略
noinclude-custom-mode=自定义包处理策略
gi-version=GI 命名空间版本
numba-enable-jit=允许 Numba JIT
playwright-include-browser=Playwright 浏览器
spacy-language-model=spaCy 语言模型
`.trim().split('\n').map(line => [line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1)]));
const choices = {
  mode:['accelerated','standalone','onefile','app','app-dist','module','package','dll'],
  'onefile-cache-mode':['auto','temporary','cached'], 'update-check':['never','force','error','warning','info'],
  'file-reference-choice':['runtime','original','frozen'], 'module-name-choice':['runtime','original'],
  reproducible:['auto','yes','no'], lto:['auto','yes','no'], 'static-libpython':['auto','yes','no'], 'pgo-python-error-exit':['yes','no'],
  'progress-bar':['auto','barflow','tqdm','rich','none'], 'windows-console-mode':['force','disable','attach','hide'],
  'macos-app-console-mode':['disable','force'], 'linux-app-console-mode':['disable','force'],
  'macos-app-mode':['gui','background','ui-element'], 'windows-installer-mode':['multiuser','user','machine'],
  'numba-enable-jit':['yes','no'], target:['native','wasm32-wasi','i686-w64-mingw32'],
};
const repeated = new Set(`python-flag main include-package include-module include-plugin-directory include-plugin-files recompile-extension-modules follow-import-to nofollow-import-to include-package-data include-data-files include-data-dir noinclude-data-files include-data-files-external include-raw-dir include-distribution-metadata noinclude-dlls nowarn-mnemonic container-requirements container-shared-path user-package-configuration-file no-deployment-flag force-runtime-environment-variable experimental disable-cache clean-cache report-user-provided report-template windows-icon-from-ico macos-target-arch macos-app-protected-resource enable-plugins disable-plugins user-plugin module-parameter show-source-changes noinclude-custom-mode gi-version playwright-include-browser spacy-language-model`.split(' '));
const pathDirs=new Set(`include-plugin-directory include-raw-dir container-wheels-dir output-dir create-environment-from-report wasi-python-prefix wasi-sdk-path`.split(' '));
const pathFiles=new Set(`python-for-scons main user-package-configuration-file container-podman-path pgo-executable windows-icon-from-exe onefile-windows-splash-screen-image macos-app-icon macos-sign-keyring-filename linux-app-icon windows-nsis-path windows-installer-license-file linux-installer-appimagetool-path user-plugin win32-python-exe`.split(' '));
const outputs=new Set(`output-dir output-filename xml pgo-json report show-modules-output verbose-output macos-installer-output windows-installer-output linux-installer-output`.split(' '));
const options=[];let group='output',current;
for(const line of source.split(/\r?\n/)){
 const section=/^  (\S.*):\s*$/.exec(line);if(section){group=groups[section[1]]??(section[1].startsWith('Plugin options of ')?'plugins':null);if(!group)throw Error('Unknown section: '+section[1]);current=null;continue;}
 const match=/^\s{2,4}--([\w-]+)(?:=([A-Z_]+))?\s*(.*)$/.exec(line);
 if(match){const [,key,value,hint]=match;const kind=!value?'flag':repeated.has(key)?'list':choices[key]?'choice':'text';
   current={key,label:labels[key]??key,group,kind,hint};if(choices[key])current.choices=choices[key];if(pathDirs.has(key))current.path='directory';if(pathFiles.has(key)||outputs.has(key))current.path=pathDirs.has(key)?'directory':'file';if(outputs.has(key))current.output=true;
   options.push(current);
 }else if(current&&/^\s{20,}\S/.test(line))current.hint+=' '+line.trim();
}
if(options.length<180||new Set(options.map(o=>o.key)).size!==options.length)throw Error('Incomplete or duplicate Nuitka help snapshot');
for(const option of options){if(!labels[option.key])throw Error('Missing label for '+option.key);option.hint=option.hint.replace(/([a-z])- ([a-z])/g,'$1$2');}
const content=JSON.stringify({source:'nuitka--help.txt',sha256:createHash('sha256').update(source).digest('hex'),options},null,2)+'\n';
const file=new URL('src/options.generated.json',root);if(await readFile(file,'utf8').catch(()=>null)!==content)await writeFile(file,content);
console.log(`Nuitka help snapshot: ${options.length} options`);
