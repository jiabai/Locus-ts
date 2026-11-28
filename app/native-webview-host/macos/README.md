# macOS 系统网页宿主

使用 macOS 14+ 的 AppKit、WebKit、Network 和 Security 公共接口。构建器需要将 `Main.swift`、
`HostProtocol.swift`、`WebPageHost.swift`、`PolicyDelegate.swift`、`Extraction.swift` 编译为
`AppWebViewHost.app/Contents/MacOS/app-webview-host`，使用本目录 Info.plist 和 entitlements.plist
签名。Swift 编译参数包含 `-swift-version 5 -parse-as-library` 和上述四个 framework。

启动参数严格使用 `--operation-id <canonical UUID>`。helper 从私有 stdin 管道读取 init，核验 operation ID
匹配启动参数，完成身份、权限与配置检查后发送 ready，收到 start 后开始导航。
协议记录上限为40 MiB；Foundation JSON 实现解析消息，字段、版本、UUID 和平台参数执行闭集验证。
stdout 只输出协议 JSON，诊断不输出网址、页面或正文。

任务使用独立 nonPersistent data store，在创建 view 和 load 前设置 CONNECT proxy；不启用代理 failover。
主页面与子框架的地址检查分别处理：主页面拒绝会终止任务，子框架拒绝只取消该次导航。
最多16项检查同时进行，其余最多512项排队；排队期限10秒，活动检查期限2秒。
超时请求完成拒绝回调后保留检查名额直到父进程答复，防止两端在途数量不一致。
代理不按累计请求数量拒绝页面；最多16条活动连接，接受新连接前等待名额，监听队列提供背压。
代理保留64 MiB可见字节预算，停止时同时释放活动连接和等待名额。
CONNECT隧道连续5秒没有实际字节读写时关闭，释放名额供等待的其他来源使用；活动传输更新期限。
提取前等待当前主页面的地址检查完成并要求Document完成加载与稳定；子框架检查独立，拒绝的子框架不能代替有效正文。
诊断仅发送最多16条封闭原因/资源类别JSON，不记录URL、域名、Cookie或正文。
页面运行于隐藏窗口中的真实 WKWebView。固定脚本在独立 WKContentWorld 读取 Document，通过原生
callAsyncJavaScript 回调返回正文。JavaScript 消息桥、页面消息处理器、Tauri 和自定义 scheme 均未安装。
结束时使回调失效、停止加载、解除 delegates、释放 view/data store 并退出自有 helper。
系统 WebKit XPC 生命周期由系统管理；HTTP 代理以外的网络能力仍受系统 WebKit 公开接口限制。

在 macOS 的仓库根目录运行以下命令，由构建脚本编译 Swift 协议测试并执行。

```sh
node scripts/build-system-webview-host.mjs --test-protocol
```

2026-11-05 的 macOS Intel 和 Apple Silicon 验收覆盖了 Swift 协议、静态及 JavaScript 网页的提取、保存与重新打开，并核验当时应用和 DMG 内的宿主、资源与临时签名。图形界面、Gatekeeper 与权限交互、部分 WebView 专项安全测试仍待验证。该记录对应当时的提交；当前发行包的 Deno worker 需要独立验证。[验收记录](../../../docs/exec-plans/completed/2026-11-05-release-readiness-plan.md)
