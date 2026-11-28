# Locus Web Marketing Design References

状态：Draft reference material。

本目录保存 Locus 宣传站的设计参考。桌面客户端使用 `app/` 中的样式。

## 文件职责

- [Apple 网站视觉分析](apple-DESIGN.md) 记录排版、颜色与布局参考。
- [`globals.css`](globals.css)：宣传站的初始设计变量种子；只有在未来宣传站实现明确采用后，才应迁移到对应 Web 工程并转化为正式 token。
- [宣传站设计规范](../docs/design-docs/web-marketing-site-design.md) 定义 Locus 宣传站的体验、内容和验收要求。

## 使用边界

- 当前桌面 App 不导入本目录中的 CSS。
- 本目录不得存放产品截图、字体文件、Apple 素材或其他来源和授权不明确的资产。
- 开始实现宣传站前，必须先建立对应 product spec 和 active ExecPlan，并重新确认品牌、可访问性、性能、隐私和发布要求。
- `globals.css` 保存宣传站早期使用的设计变量。站点维护的变量位于独立工程的 `site/src/styles/tokens.css`。
