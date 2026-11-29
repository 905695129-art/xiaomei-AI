# Heart Studio 媒体存储实施契约（供应商中立）

## 当前 V148 媒体数据链路（已从 APK HTML 核对）
- 媒体文件保存在 IndexedDB：数据库 `heartStudioV1Media`，对象仓库 `blobs`。
- 每条内容保存 `blobKey`、`name`、`mime`、`size`；页面通过 `getMediaBlob(blobKey)` 读取 Blob 并创建临时 Object URL。
- 完整备份导出时读取 Blob 并转成 data URL 字段 `mediaData`；导入时再写回 IndexedDB。
- 因而分享 JSON 不能直接序列化本机 `blobKey`：接收者设备没有创建者设备的 IndexedDB。也不应把大体积 base64 塞进分享 JSON。

## 统一媒体契约
实现见 `backend/media/contract.ts`。前端 adapter 和境内云后端只依赖此契约，不依赖供应商 SDK。

### 上传流程（两阶段发布）
1. 创建分享草稿，服务端生成不可预测的 project/share ID，状态为 `draft`。
2. 客户端从本地 IndexedDB 读取 Blob，计算 SHA-256，申请上传票据。
3. 服务端校验登录/创建者 secret、项目归属、媒体数量/总配额、允许 MIME、单文件大小；返回短时、单对象、仅 PUT 的签名 URL。
4. 客户端直传私有对象存储；不把对象设置为 public。
5. 客户端调用 finalize；服务端从对象存储读取真实对象元数据和文件头，校验实际字节数、SHA-256、魔数 MIME 与声明一致，再将媒体记录标记为 ready。
6. 全部媒体 ready 后才 finalize share；只有 active share 能被接收者读取。
7. 接收者读取分享 JSON 时只得到 mediaId；经 shareId/有效期/撤销状态授权后，服务端返回短时下载 URL。
8. 分享撤销、过期或作品删除时，异步幂等清理对应对象；未完成上传的 draft 由 TTL 清理任务回收。

### 默认安全边界（上线前可调参）
- 单文件上限：图片 12 MiB、音频 20 MiB、视频 80 MiB。
- 单作品媒体总配额：200 MiB；同时限制媒体数量（建议 100 个）和分享总 JSON 体积。
- MIME 白名单：JPEG/PNG/WebP；MP3/MP4 audio/Ogg/WebM/WAV；MP4/WebM/QuickTime video。拒绝 SVG、HTML、脚本和未知类型。
- 服务器必须检查真实文件签名、大小和 SHA-256，不能信任浏览器的 `File.type`、扩展名或客户端 checksum。
- object key 使用服务端随机 ID（例如 `shares/{shareId}/{mediaId}`），禁止用户提供路径；bucket 私有，关闭公开列举。
- 上传/下载 URL 有效期建议 5 分钟；限制方法、对象 key、Content-Type 和最大长度；不要把签名 URL 写入日志。
- service-role/云访问密钥只在服务端密钥管理中；前端、APK、公开仓库都不得出现。
- 先创建 pending media record 再签发 URL；未 finalize 的记录和对象按 TTL 清理，避免孤儿对象。
- 删除必须幂等；删除分享时先将分享置为 revoked/expired，再异步删对象，防止删除过程中仍可签发下载 URL。

## 供应商落地映射
- 阿里云候选：OSS 私有 Bucket + 服务端 STS/签名 URL + 境内 API/函数计算 + 境内 PostgreSQL；数据库与 OSS 同地域，服务端密钥放 KMS/环境密钥管理。
- 华为云候选：OBS 私有桶 + 临时授权/签名 URL + FunctionGraph/API 网关 + 境内 PostgreSQL。
- 两者都必须核对目标地域、三网可达性、备案主体、跨域 CORS、回源/下载流量计费和生命周期规则；此文档不代表已选定供应商或已创建资源。

## 前端接入原则
- 保留 IndexedDB 作为离线草稿和本机预览缓存。
- 发布时上传媒体并将分享数据中的 `blobKey` 替换为 `mediaId`（建议增加 `mediaRef` 字段，保留原 blobKey 只用于本地）。
- 接收端若有 `mediaRef`，走云端短时下载 URL；若只有 `blobKey`，仅在同设备本地预览使用。
- 旧作品和导入/导出格式保持兼容；不得删除用户本地 Blob，除非用户明确删除本地媒体。
- 目前没有实际云服务 endpoint、域名、签名实现和大陆实测，因此不能接入或宣称云端媒体分享已可用。

## 测试
`contract_test.ts` 覆盖请求校验、大小/MIME 边界和常见媒体魔数。真实供应商 adapter 还必须增加签名 URL 权限、越权访问、过期、撤销、对象删除、配额竞争、断点失败/重试、内容与声明 MIME 不一致等集成测试。
