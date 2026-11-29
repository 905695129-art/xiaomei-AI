# Alibaba OSS PostObject provider

This is an implementation boundary for private media uploads. It is code only:
no OSS bucket, domain, credentials, cloud account, or production endpoint is provisioned by this repository change.

## Upload flow

1. The trusted API authenticates the creator and atomically reserves the media quota in the database.
2. `OssPostObjectProvider.createUploadAuthorization` builds a short-lived policy and signs it with OSS Signature V4.
3. The API returns a `POST` ticket containing the bucket upload host and exact form fields. It never returns AccessKeySecret.
4. The browser builds `FormData`, appends every returned field, and appends exactly one `file` part LAST. The file part must carry the declared MIME type. Do not manually set the multipart Content-Type request header; the browser must generate the boundary.
5. The browser posts to the configured HTTPS bucket host. A successful PostObject response is 204.

The policy binds the exact object key, MIME, maximum object size, and 5-minute authorization window. OSS PostObject is a multipart form upload, not a PUT upload. The provider-neutral service now preserves the provider's HTTP method and form fields so the client can support this difference without guessing.

## V4 signing

The signer implements the documented POST V4 flow:

- UTF-8 JSON policy -> Base64 policy string.
- Date key: HMAC-SHA256(`aliyun_v4` + AccessKeySecret, YYYYMMDD).
- Region key -> service key (`oss`) -> request key (`aliyun_v4_request`).
- Signature: lowercase hexadecimal HMAC-SHA256(signing key, Base64 policy).

When STS credentials are supplied, `x-oss-security-token` is included in both the policy and the form fields. The signer must only run in a trusted server environment. Never put the secret, derived signing key, or server configuration in browser code or logs.

## Remaining production work

The adapter delegates object inspection, private download ticket creation, and deletion to an injected server-side `OssPrivateObjectOperations`. A production implementation still needs:

- OSS SDK-backed HEAD/GET/read-stream/delete operations and a trusted media parser for actual audio/video tracks, dimensions, duration, byte count, and SHA-256.
- A service-role-only API endpoint that connects creator authorization, database quota reservation, this provider, finalization, and download tickets.
- A cleanup worker schedule and operational alerting.
- Browser FormData upload and media download integration in the V148 UI.
- Real bucket/domain/CORS configuration, credentials management, TLS, billing controls, and mainland ISP testing without VPN/proxy/custom DNS.

For mainland deployment, configure a verified HTTPS custom domain on the bucket and use that exact domain as `host`. Do not assume the default public OSS endpoint or a nearby overseas region is reliable for mainland residential networks.

## References

- Alibaba Cloud [POST V4 signature](https://help.aliyun.com/en/oss/developer-reference/signature-version-4-recommend)
- Alibaba Cloud [PostObject form upload](https://help.aliyun.com/zh/oss/developer-reference/postobject)
