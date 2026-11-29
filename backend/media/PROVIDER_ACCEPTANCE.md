# 境内对象存储适配验收规范

状态：设计约束，尚无真实云账号、Bucket、密钥或部署。

## 阿里云 OSS 核验结论

截至 2026-11-29，阿里云官方文档推荐使用 OSS V4 预签名 URL；PUT/GET 均支持短时签名，且签名时指定的请求头必须与客户端实际请求一致。

**重要限制：OSS 预签名 PUT URL 不支持 `content-length-range`。** 因此当前 `MediaObjectProvider.createPutTicket({ maxBytes })` 的参数不能被解释为 OSS 已在存储入口强制限制了上传字节数。仅在 finalize 阶段检查大小，无法避免超大请求先消耗网络和对象存储资源。

正式 OSS 实现不得静默忽略该限制。必须采用下列一种经过验证的方案：

1. 使用 OSS POST Policy 上传，并在 Policy 中强制 `content-length-range`，同时固定 key、Content-Type、过期时间；服务端验证返回结果。
2. 使用受控上传网关/服务端中转，在接收流时硬限制字节数，再写入私有 Bucket；必须评估带宽、超时和成本。
3. 若使用 PUT 预签名，只能作为明确接受“上传后校验、上传前无硬字节上限”的受限方案，不得标记为完整满足媒体大小安全要求，也不得直接用于公开生产。

## OSS 实现硬性要求

- 使用官方 OSS SDK 的 V4 签名能力；不自行复制未经测试的签名算法。
- Bucket 必须为私有，关闭公共读/列举；客户端永远不接触 AccessKey ID/Secret。
- 只允许服务端生成的随机 object key；不得使用用户文件名作为 key。
- 上传授权绑定单一对象、单一方法、固定 MIME、短有效期；上传票据不可跨对象复用。
- 上传完成后由服务端读取对象，核对真实字节数、SHA-256、容器和真实音视频轨道。
- 生成下载 URL 前后都检查分享状态；下载 URL 短时有效，禁止写日志。
- 删除操作幂等；删除失败进入已有清理队列重试。
- Bucket CORS 仅允许正式站点 Origin，并仅开放必要方法和请求头。
- 生产环境优先使用 RAM 最小权限角色/短期凭证；禁止把长期密钥放进浏览器、APK、仓库或日志。
- 通过 OSS 自定义域名、HTTPS 证书、CNAME 和大陆备案要求核验后，才允许启用浏览器直传。

## Provider 接口未满足项

当前 `MediaObjectProvider` 仍是供应商中立接口；仓库尚无真实 OSS/OBS SDK 实例、签名上传端点、对象回读实现或可信媒体轨道解析器。尤其 `inspectObject` 必须使用可信媒体解析器，不能仅靠文件魔数伪装成轨道验证。

实现 OSS provider 时必须增加集成测试：签名 URL 的 method/key/content-type/expiry；POST Policy 大小边界；错误 MIME；对象不存在；回读摘要不一致；删除重试；CORS 预检；并在真实 Bucket 上做一次端到端验收。

## 官方依据

- OSS V4 预签名 URL：https://www.alibabacloud.com/help/en/oss/developer-reference/add-signatures-to-urls
- OSS 预签名上传流程：https://www.alibabacloud.com/help/en/oss/user-guide/upload-files-using-presigned-urls
- OSS 上传类型/大小限制（明确说明 URL 签名不支持 content-length-range）：https://www.alibabacloud.com/help/en/oss/how-do-i-limit-object-formats-and-sizes-when-i-upload-objects-to-oss

此文档是工程验收规范，不代表 OSS 已开通、适配、部署或完成大陆网络验证。
