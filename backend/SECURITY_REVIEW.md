# V149 API 安全审查记录

审查对象：匿名分享 API、数据库迁移与客户端 adapter。此记录用于上线前持续整改，不代表已经完成第三方安全审计。

## 本轮已修复

1. **请求体大小在 JSON 解析前限制**：新增共享 `readJson`，先检查 Content-Length，再流式读取并限制实际字节数，避免只在 JSON parse 后检查造成大请求先占用内存。
   - create-share：最大约 1.56 MB（作品 JSON 1.5 MB 加少量协议开销）。
   - submit-response：请求体最多 24 KB，回应 JSON 仍另有 20 KB 限制。
   - manage-share：请求体最多 8 KB。
   - 非 JSON、无效 JSON、超限请求分别返回明确 4xx，不再全部变成 500。
2. **RPC 最小权限**：访问计数函数从 `SECURITY DEFINER` 改为 `SECURITY INVOKER`。Edge Function 使用 service_role 调用，而 service_role 本身已有相应表权限；不需要让函数以定义者权限运行。执行权限仍只授予 service_role。
3. **Data API 最小授权**：Supabase 自 2026-10-30 起对新建的 `public` 表要求显式 GRANT。迁移现已只向 `service_role` 授予两张业务表的 CRUD 权限，继续撤销 `anon` / `authenticated`，避免部署后 Edge Function 因缺少表权限失败，同时不开放客户端直连。
4. **响应安全头**：统一添加 `Cache-Control: no-store` 和 `X-Content-Type-Options: nosniff`。

## 尚未解决的上线阻断项

- **速率限制/滥用防护（应用层已实现，部署前仍有运维项）**：四个公开接口已接入数据库原子固定窗口限流，并按 IP、share token 或 creatorSecret 分桶；阈值见 README。限流迁移尚未应用到数据库，WAF/网关层 DDoS 防护、过期桶清理和告警尚未配置。
- **分享 token URL 暴露面（本轮已缓解）**：读取分享接口已改为 POST，token 放在 JSON 请求体中，不再放在 query string，降低浏览器历史、Referer 和常规 URL 访问日志泄露风险。仍需确保代理/应用日志不记录请求体，并在分享页设置严格 Referrer-Policy、禁用第三方分析脚本读取页面上下文。
- **CORS 仍为通配符**：目前接口是公开分享模型，通配符并不替代 token 校验。正式域名确定后应收窄允许来源，并保留非浏览器客户端所需访问策略。
- **项目数据结构校验（本轮已补 V148 业务 schema）**：除递归 JSON 树约束外，新增逐字段校验：版本备份产品标识、模式/主题枚举、章节 ID 唯一、价格范围、章节提示长度、项目文本字段、图片 data URL MIME、内容类型枚举和每个内容项的章节引用。新增回归测试覆盖有效备份、缺失章节、重复 ID、本机媒体指针、未知类型和 SVG data URL。
- **媒体链路仍未完成**：当前明确拒绝 `mediaData` 与本机 IndexedDB `blobKey`，防止跨设备分享后媒体丢失；待私有对象存储、签名上传/下载和 MIME/大小校验完成后再开放媒体内容。
- **媒体链路**：图片/音频/视频尚未进入私有对象存储，不能把 base64 大媒体塞入项目 JSON；需要短期签名上传/下载、文件大小/类型校验、配额和删除清理。
- **运维与数据治理**：尚无用户删除/数据导出流程、举报审核、备份恢复演练、告警与日志脱敏策略、隐私政策和服务条款。
- **密钥保护**：service-role key 只能放在 Edge Function secrets，不能进入前端、APK、公开仓库或日志。creatorSecret 只返回一次，前端接入时要提醒创建者安全保存。
- **真实支付**：当前没有订单、支付渠道、服务端到账回调或退款校验，界面必须继续明确标注模拟支付。

## 中国大陆网络与部署判断

- 产品验收地区是中国大陆普通家庭宽带与手机网络，测试时 VPN、代理、网络加速器和特殊 DNS 全部关闭。
- Supabase 当前公开区域列表没有中国大陆节点；新加坡是候选区域，不是已确认的生产选择。Supabase 文档明确项目主区域创建后不能直接更换，迁移需要新建项目。
- 境外源站即使配合 CDN，大陆节点未缓存时仍可能跨境回源，不能保证每条动态 API 链路可用。CDN 若覆盖中国大陆，需先核实备案要求。
- 在没有中国电信/联通/移动家庭宽带实测数据之前，不创建 Supabase 项目、不锁定新加坡区域、不对外承诺免 VPN 可用。

## 持久化限流（本轮新增）

- 新增 `heart_studio_rate_limits` 表与 `consume_heart_studio_rate_limit` 原子 RPC，使用固定窗口 + `INSERT .. ON CONFLICT DO UPDATE`，并发请求不会绕过计数。
- 限流表启用 RLS；匿名/认证角色无权限，只有 service_role 有表访问权和 RPC EXECUTE 权。RPC 使用 `SECURITY INVOKER`，不使用额外高权限上下文。
- IP、分享 token、创建者密钥均在进入数据库前使用服务端 service-role secret 做 HMAC-SHA-256；数据库不保存原始标识，也避免对低熵 IP 哈希做离线字典反查。
- 各端点已接入 route-specific bucket，并在 RPC 缺失/报错或无法取得可信边缘 IP 时 fail-closed。
- 限流阈值见 `backend/README.md`；需结合真实流量调整。固定窗口允许边界处短时突发，后续可按需要升级为滑动窗口/令牌桶。
- 过期桶清理任务、WAF/网关层 DDoS 防护尚未配置；迁移尚未应用到任何 Supabase 项目，不能视为线上保护已生效。

## 本轮验证状态

- 最新 GitHub Actions 检查：运行编号 `46248239323`，结果 `success`；包含格式检查、5 组 V148 schema 测试、5 组限流测试及 4 个 Edge Function 类型检查。
- CI 成功只代表 Deno 单元测试与类型检查通过；SQL 迁移尚未在真实 Postgres 执行，Supabase 项目未创建/部署，端到端和中国大陆无 VPN 网络测试未完成。
