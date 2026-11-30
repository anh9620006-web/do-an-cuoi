# Cách code được tổ chức và triển khai

Tài liệu này giải thích các mẫu code đang dùng trong dự án và nơi tìm chúng khi cần đọc hoặc chỉnh sửa.

Hướng dẫn cài đặt, chạy dự án và cấu hình dịch vụ nằm trong [README.md](./README.md).

## Công nghệ và luồng chạy

- **Giao diện:** React + TypeScript. `src/main.tsx` tạo React root; `src/App.tsx` quản lý phiên đăng nhập, tải dữ liệu và điều phối các trang.
- **API phía trình duyệt:** các hàm gọi API được nhóm theo chức năng trong `src/api/`; kiểu dữ liệu dùng chung nằm trong `src/types/`.
- **API Base URL và proxy:** `src/api/client.ts` ghép endpoint với `VITE_API_BASE_URL` (mặc định `/api`); Vite chuyển tiếp đường dẫn `/api` qua `API_PROXY_TARGET`, không để frontend phụ thuộc vào hostname backend.
- **Máy chủ:** Express chạy bằng Node.js trong `server/index.js`; MongoDB là nơi lưu dữ liệu nếu cấu hình `MONGODB_URI`, nếu không ứng dụng dùng bộ nhớ RAM.
- **Kiểm tra website:** máy chủ lên lịch mỗi phút bằng `node-cron`, sau đó chỉ kiểm tra website đã đến hạn. Quy tắc phân quyền, chẩn đoán, URL và email được tách thành các module riêng trong `server/`.
- **Monitoring Agent:** chương trình Node.js riêng trong `agent/` thu thập chỉ số máy chủ qua `systeminformation`, gửi HTTPS tới API trung tâm; middleware Express tùy chọn lấy số liệu Traffic từ chính ứng dụng.

Luồng dữ liệu thường gặp:

1. Trang hoặc component gọi hàm phù hợp trong `src/api/`.
2. `src/api/client.ts` gửi access JWT dạng Bearer, tự dùng HttpOnly refresh cookie để xin access JWT mới khi cần, đọc JSON và chuyển lỗi HTTP thành `ApiError`.
3. Route tương ứng trong `server/index.js` xác thực quyền, đọc hoặc cập nhật dữ liệu, rồi trả JSON.
4. React cập nhật state và render lại giao diện.

## Kẻ bảng: dùng HTML table và dữ liệu React

Dự án không dùng thư viện tạo bảng riêng. Mỗi bảng được dựng bằng các thẻ HTML `<table>`, `<thead>`, `<tbody>`, `<tr>`, `<th>` và `<td>`. Dữ liệu hàng được lặp bằng `.map()`; mỗi hàng có `key` ổn định để React nhận biết khi danh sách thay đổi.

| Bảng | Nơi dựng bảng | Cách tạo hàng |
| --- | --- | --- |
| Website giám sát | `src/components/monitor-management.tsx`, component `MonitorTable` | Lọc theo tên hoặc URL, rồi `filtered.map(...)`; lấy số liệu báo cáo tương ứng từ `Map` theo `monitor.id`. Cột ngày kiểm tra và hành động được ẩn/hiện theo `compact` và `readOnly`. |
| Lịch sử kiểm tra | `src/components/monitor-management.tsx`, component `HistoryDialog` | `checks.map(...)`; mỗi hàng hiển thị thời điểm, trạng thái, HTTP, độ trễ và lỗi/chẩn đoán. |
| Hiệu suất báo cáo | `src/views/ReportsPage.tsx` | `selectedReport.monitors.map(...)`; các giá trị được định dạng qua helper trong `src/utils/format.ts`. |
| Tài khoản | `src/views/UsersPage.tsx` | `accounts.map(...)`; các ô có thể chứa điều khiển như chọn role và nút khóa, sửa, gán website hoặc xóa. |

Mẫu tối giản của một bảng danh sách:

```tsx
<table>
  <thead>
    <tr><th>TÊN</th><th>TRẠNG THÁI</th></tr>
  </thead>
  <tbody>
    {items.map((item) => (
      <tr key={item.id}>
        <td>{item.name}</td>
        <td>{item.status}</td>
      </tr>
    ))}
  </tbody>
</table>
```

Các màn hình bọc bảng trong phần tử có class `table-scroll` hoặc `users-table-scroll` để cuộn ngang trên màn hình nhỏ. Kiểu chung của bảng (`width`, `border-collapse`, màu tiêu đề, khoảng cách ô và hover) nằm trong `src/index.css`; các kiểu riêng theo chức năng cũng nằm trong file CSS này. Hàm `tw()` ở cuối `src/components/monitor-management.tsx` và `src/views/tailwind.ts` ánh xạ một số tên class sang tiện ích Tailwind; tên class không được ánh xạ vẫn được dùng như CSS class thông thường.

## Component, state và truyền dữ liệu

- Mỗi màn hình được tách theo chức năng trong `src/views/` và được ghép ở `src/views/PageContent.tsx`.
- Luồng hiển thị trang: menu trong `src/components/AppShell.tsx` gọi `onPageChange(id)` → `src/App.tsx` cập nhật state `page` và truyền vào `PageContent` → `src/views/PageContent.tsx` dùng `switch (props.page)` để chọn component trang.
- Bảng dưới đây chỉ rõ trang nào xuất hiện theo từng mục menu và component chịu trách nhiệm hiển thị nội dung:

| Mục trên menu | Giá trị `page` | Component hiển thị | Nội dung chính |
| --- | --- | --- | --- |
| Tổng quan | `dashboard` | `src/views/DashboardPage.tsx` | Thẻ chỉ số, trạng thái website, sự cố đang diễn ra, biểu đồ uptime và bảng hiệu suất website. |
| Website giám sát | `monitors` | `src/views/MonitorsPage.tsx` → `MonitorTable` trong `src/components/monitor-management.tsx` | Danh sách website, tìm kiếm, trạng thái và thao tác quản lý; dialog thêm/sửa và lịch sử cũng ở `monitor-management.tsx`. |
| Lịch sử sự cố | `incidents` | `src/views/IncidentsPage.tsx` | Danh sách sự cố, lọc theo trạng thái/website và xem bản ghi được chọn từ biểu đồ. |
| Báo cáo | `reports` | `src/views/ReportsPage.tsx` | Chỉ số tổng hợp, biểu đồ phản hồi, bảng theo website và nút xuất CSV. |
| Quản lý tài khoản | `users` | `src/views/UsersPage.tsx` | Tạo/sửa tài khoản, Gmail, role, khóa/mở khóa, xóa và gán website. Chỉ Admin thấy mục này. |
| Đăng nhập / đăng ký / quên mật khẩu | Không thuộc menu; hiển thị khi chưa có phiên đăng nhập | `src/components/AuthScreen.tsx` và `src/components/ForgotPasswordForm.tsx` | `src/App.tsx` hiển thị `AuthScreen` khi `currentUser` chưa có; biểu mẫu gọi API trong `src/api/auth.ts`. |
| Đăng xuất | Nút trong thanh bên của ứng dụng | `src/components/AppShell.tsx` → `handleLogout` trong `src/App.tsx` | Nút Đăng xuất gọi callback; callback gửi `POST /api/auth/logout`, xóa dữ liệu phiên khỏi state và quay về màn hình đăng nhập. |

- Trạng thái trang hiện tại được khai báo kiểu `Page` trong `src/types/app.ts`; danh sách menu được tạo trong `src/App.tsx`. Trang tài khoản chỉ được thêm vào menu khi `currentUser.role === 'admin'`, còn `UsersPage` cũng kiểm tra quyền trước khi hiển thị nội dung.
- Component con nhận dữ liệu và callback qua props; ví dụ `MonitorsPage` chuyển danh sách và các thao tác xuống `MonitorTable`.
- State giao diện dùng `useState`; tác vụ phụ thuộc dữ liệu hoặc vòng đời dùng `useEffect`. Ví dụ `HistoryDialog` tải lịch sử khi website hoặc khoảng thời gian thay đổi trong `src/components/monitor-management.tsx`.
- `src/App.tsx` là nơi điều phối dữ liệu cấp ứng dụng. Hàm `refresh` tải các nhóm dữ liệu đồng thời bằng `Promise.all`; dashboard tự làm mới mỗi 30 giây.
- Kiểu props của trang được tập trung trong `src/views/types.ts`, kiểu dữ liệu API trong `src/types/monitor.ts` và `src/types/app.ts`.

## API và backend

- `src/api/monitors.ts`, `src/api/reports.ts`, `src/api/incidents.ts`, `src/api/auth.ts` và `src/api/health.ts` đóng gói endpoint theo nhóm chức năng.
- `src/api/client.ts` là lớp gọi HTTP dùng chung. Access token chỉ được giữ trong bộ nhớ của tab; refresh token nằm trong cookie HttpOnly và được xoay vòng qua MongoDB. Response lỗi được ném thành `ApiError` thay vì trả dữ liệu thành công giả.
- Route Express được khai báo trong `server/index.js`. Ví dụ API website gồm `GET/POST /api/monitors`, `PATCH/DELETE /api/monitors/:id` và `POST /api/monitors/:id/check`.
- Agent credential riêng được đổi thành JWT ngắn hạn qua `/api/agent/auth`; `agent_type` và audience tách biệt Monitoring với Log. Admin tạo/quản lý Agent và đọc lịch sử qua `/api/agents`.
- Kiểm tra quyền được tách trong `server/authorization.js`; các module liên quan khác gồm `server/auth.js`, `server/diagnosis.js`, `server/ai-diagnosis.js` và `server/email-delivery.js`.
- Schema MongoDB cho website, lượt kiểm tra và sự cố được khai báo bằng Mongoose trong `server/index.js`.

### Danh mục API hiện có

Danh sách dưới đây được đối chiếu với route trong `server/index.js` và `server/auth.js`. Tất cả endpoint có tiền tố `/api`; body JSON được giới hạn tối đa 20 KB. Frontend gọi các đường dẫn tương đối qua API client và Vite Proxy.

#### Health

| Method | Endpoint | Quyền | Mục đích |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Công khai | Trạng thái API, chế độ lưu trữ, SMTP và cấu hình AI. |

#### Authentication và tài khoản

| Method | Endpoint | Quyền | Body / ghi chú |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Công khai | `{ username, password, email }`; đăng ký User, cần MongoDB. |
| `POST` | `/api/auth/login` | Công khai | `{ username, password }`; trả user và token bundle gồm access JWT RS256 (1 giờ), refresh token opaque (30 ngày); refresh cũng được đặt trong cookie HttpOnly. |
| `POST` | `/api/auth/refresh` | Refresh token | `{ refresh_token }` (Postman) hoặc cookie HttpOnly (trình duyệt); xoay refresh token và trả bundle mới. |
| `POST` | `/api/auth/forgot-password` | Công khai | `{ email }`; gửi mã đặt lại mật khẩu nếu SMTP hoạt động. |
| `POST` | `/api/auth/reset-password` | Công khai | `{ email, code, password }`; mã có thời hạn và số lần thử giới hạn. |
| `POST` | `/api/auth/logout` | Công khai | `{ refresh_token }` (hoặc refresh cookie) và Bearer access token; thu hồi token/session hiện tại; trả `204`. |
| `GET` | `/api/auth/me` | User/Admin JWT | Bearer token; xác minh chữ ký RS256, `iss`, `aud`, `exp`, `jti`, trạng thái user và role hiện hành. |
| `PATCH` | `/api/auth/me` | User/Admin JWT | Cập nhật `{ username?, email?, currentPassword?, password? }`; đổi mật khẩu sẽ thu hồi phiên cũ và cấp token bundle mới cho phiên hiện tại. |
| `GET` | `/api/auth/admin/users` | Admin | Liệt kê tài khoản. |
| `POST` | `/api/auth/admin/users` | Admin | `{ username, password, role?, email? }`; tạo tài khoản. |
| `PATCH` | `/api/auth/admin/users/:id` | Admin | Cập nhật `username`, `email`, `role`, `isActive` và/hoặc `password`. |
| `DELETE` | `/api/auth/admin/users/:id` | Admin | Xóa tài khoản và thu hồi phiên; trả `204`. |

#### Website Monitoring

| Method | Endpoint | Quyền | Body / query / mục đích |
| --- | --- | --- | --- |
| `GET` | `/api/monitors` | Đã đăng nhập | Liệt kê website; User chỉ thấy website được gán. |
| `POST` | `/api/monitors` | Admin | Tạo website: `name`, `url`; tùy chọn `ownerId`, `intervalSeconds`, `slowThresholdMs`, `enabled`. |
| `PATCH` | `/api/monitors/:id` | Admin | Cập nhật cấu hình website; body dùng các trường cấu hình ở trên. |
| `DELETE` | `/api/monitors/:id` | Admin | Xóa website cùng lịch sử checks/incidents; Agent liên kết sẽ được bỏ liên kết. |
| `POST` | `/api/monitors/:id/check` | Admin | Chạy kiểm tra website ngay. |
| `GET` | `/api/monitors/:id/checks?range=1d` | Đã đăng nhập, có quyền xem website | Lịch sử kiểm tra; `range`: `1d`, `7d`, `30d` (mặc định `1d`). |

Không có `GET /api/monitors/:id` riêng; thông tin website được lấy từ danh sách. Lịch sử sự cố được đọc qua `/api/incidents` với `monitorId`, không có route incidents lồng dưới website. Chu kỳ `intervalSeconds` hợp lệ là `60`, `300` hoặc `900`; ngưỡng SLOW từ `100` đến `30000` ms.

#### Monitoring Agent và metrics

| Method | Endpoint | Quyền | Body / query / mục đích |
| --- | --- | --- | --- |
| `POST` | `/api/agent/auth` | Agent credential riêng | `{ agent_id, token, agent_type }`, `agent_type`: `monitoring-agent` hoặc `log-agent`; trả access JWT ngắn hạn với audience/type tương ứng. |
| `POST` | `/api/monitoring/heartbeat` | Monitoring Agent JWT | `{ agentId, metrics }`; xác minh agent type/ID/version rồi lưu metrics và heartbeat; trả `202`. |
| `POST` | `/api/logs/ingest` | Log Agent JWT | `{ event }` hoặc `{ events: [...] }`; tối đa 100 events trong một request. |
| `POST` | `/api/agent/metrics` | Monitoring Agent JWT | Alias tương thích cho endpoint metrics/heartbeat cũ. |
| `GET` | `/api/agents` | Admin | Liệt kê Agent và trạng thái `ONLINE`/`OFFLINE`. |
| `POST` | `/api/agents` | Admin JWT | Tạo Agent với `{ name, agentId, intervalSeconds?, monitorId? }`; trả `credentials.monitoring_token` và `credentials.log_token` đúng một lần. |
| `PATCH` | `/api/agents/:id` | Admin JWT | Sửa `{ name, agentId, intervalSeconds }`; Agent ID phải duy nhất. Đổi ID cần cập nhật `agent_id` trong cấu hình Agent trên VM; đổi chu kỳ cần cập nhật `MONITORING_INTERVAL_SECONDS`. |
| `PATCH` | `/api/agents/:id/log-monitoring` | Admin JWT | Bật/tắt nhận Log cho Agent với `{ enabled: boolean }`; Log đang chờ được giữ cục bộ và gửi khi bật lại. |
| `POST` | `/api/agents/:id/credentials/rotate` | Admin JWT | Thu hồi credential/token hiện tại và cấp hai credential mới, trả một lần. |
| `DELETE` | `/api/agents/:id` | Admin | Thu hồi Agent và xóa lịch sử metrics; trả `204`. |
| `GET` | `/api/agents/:id/metrics?range=1d` | Admin | Đọc thông tin Agent và lịch sử mẫu; `range`: `1d`, `7d`, `30d` (mặc định `1d`). |

Credential tĩnh của từng Agent chỉ dùng để đổi lấy JWT tương ứng; không dùng role User/Admin. Monitoring JWT chỉ có audience `monitoring-agent`; Log JWT chỉ có audience `log-agent`. Cả hai bị thu hồi khi xóa Agent hoặc rotate credential. TCP JSON Lines Log Receiver vẫn giữ giao thức hiện tại nhưng kiểm tra lại JWT Agent ở mỗi message. Agent cũ có thể đổi credential cũ trong giai đoạn chuyển tiếp; hãy rotate credential để tách riêng Monitoring/Log token.

#### Chẩn đoán, sự cố và báo cáo

| Method | Endpoint | Quyền | Body / query / mục đích |
| --- | --- | --- | --- |
| `POST` | `/api/diagnosis/translate` | Đã đăng nhập | Dịch nội dung chẩn đoán; cần cấu hình AI. |
| `GET` | `/api/incidents?range=7d&monitorId=<id>` | Đã đăng nhập | Danh sách sự cố trong khoảng thời gian; User chỉ xem website được gán. |
| `GET` | `/api/reports?range=7d&monitorId=<id>` | Đã đăng nhập | Báo cáo tổng hợp, chuỗi thời gian và thống kê theo website. |

`range` trên incidents/reports hỗ trợ `1d`, `7d`, `30d` (mặc định `1d`). Chưa có API Alerts riêng (liệt kê/acknowledge/resolve) hoặc endpoint báo cáo chuyên biệt `website-health`, `server-health`, `sla`; chức năng sự cố và báo cáo hiện dùng hai endpoint trên.

## Biểu đồ, định dạng và xuất báo cáo

- `src/components/charts.tsx` dựng biểu đồ SVG và các thành phần hiển thị trạng thái như `StatusBadge`.
- `src/components/dashboard-widgets.tsx` chứa các widget dùng lại, chẳng hạn thẻ chỉ số và phần hiển thị chẩn đoán.
- `src/utils/format.ts` định dạng ngày, thời lượng, độ trễ và phần trăm; `src/utils/report.ts` chứa nhãn/khoảng thời gian và dữ liệu báo cáo mặc định.
- Xuất CSV được xử lý trong `src/App.tsx`: tạo hàng từ báo cáo hiện đang lọc, escape dấu ngoặc kép và giá trị có thể bị hiểu là công thức bảng tính, rồi tải xuống bằng `Blob`.

## Kiểm thử và kiểm tra kiểu

- Backend dùng test runner tích hợp của Node.js (`node:test`) và assertion (`node:assert/strict`); các test nằm cạnh module, ví dụ `server/authorization.test.js` và `server/diagnosis.test.js`.
- Chạy `npm test` để chạy test, `npm run lint` để kiểm tra TypeScript, và `npm run build` để tạo bản build giao diện.
- Khi thêm logic độc lập phía máy chủ, nên đặt test cạnh module tương ứng; khi thêm API hoặc trường dữ liệu, cập nhật đồng bộ kiểu trong `src/types/`, lớp API, route máy chủ và màn hình sử dụng dữ liệu đó.


## Kiểm thử JWT bằng Postman

### Cấu hình

Trên Windows PowerShell, tạo RSA key pair và cấu hình JWT trong `.env` theo [README.md](./README.md). Cần MongoDB đang kết nối. Đặt `JWT_ISSUER` bằng issuer ổn định của API và dùng HTTPS khi kết nối từ máy khác. Không chia sẻ private key, mật khẩu hoặc Agent credential.

Tạo Postman Environment với các biến:

| Variable | Nội dung |
| --- | --- |
| `base_url` | Ví dụ `http://localhost:4000` khi test local |
| `username`, `password`, `email` | Tài khoản test |
| `access_token`, `refresh_token` | Để trống, sẽ được lưu sau Login |
| `agent_db_id`, `agent_id` | Để trống, sẽ được lưu sau Create Agent |
| `monitoring_token`, `log_token` | Để trống, chỉ được cấp một lần |
| `agent_access_token`, `log_access_token` | JWT ngắn hạn của từng Agent |

### 1. Register và Login

`POST {{base_url}}/api/auth/register`

```json
{ "username": "{{username}}", "password": "{{password}}", "email": "{{email}}" }
```

Đăng ký công khai chỉ tạo role `user`. Dùng Admin đã bootstrap hoặc tài khoản mới gọi `POST {{base_url}}/api/auth/login`:

```json
{ "username": "{{username}}", "password": "{{password}}" }
```

Ở tab **Tests** của Login request, lưu token:

```javascript
const body = pm.response.json();
pm.environment.set("access_token", body.tokens.access_token);
pm.environment.set("refresh_token", body.tokens.refresh_token);
pm.environment.set("user_id", body.id);
```

Response trả `algorithm: RS256`, `expires_in: 3600`, `refresh_expires_in: 2592000`, `token_type: Bearer`. `access_token` là JWT; `refresh_token` là chuỗi opaque ngẫu nhiên, được lưu trong MongoDB dưới dạng SHA-256 hash và xoay vòng.

### 2. Decode access JWT local

Không cần đưa JWT lên dịch vụ decode bên ngoài. Dán token trực tiếp vào prompt PowerShell cục bộ:

```powershell
$jwt = Read-Host "Paste access_token locally"
$payload = $jwt.Split('.')[1].Replace('-', '+').Replace('_', '/')
while ($payload.Length % 4) { $payload += '=' }
[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload))
```

Kiểm tra `iss`, `sub`, `aud`, `iat`, `exp`, `jti`, `email`, `name`, `role`, `agent_type`, `device_name`. Decode chỉ đọc payload; API vẫn xác minh RS256 signature, issuer, audience và expiration.

### 3. Protected API và role

Gọi `GET {{base_url}}/api/auth/me`, chọn **Authorization → Bearer Token** rồi nhập `{{access_token}}`. Thành công trả user hiện tại. Gọi `GET {{base_url}}/api/agents` với User phải trả `403`; với Admin trả danh sách Agent. Token thiếu/sai/hết hạn phải trả `401`.

### 4. Refresh, hết hạn và logout

`POST {{base_url}}/api/auth/refresh`

```json
{ "refresh_token": "{{refresh_token}}" }
```

Dùng lại script Tests của Login để cập nhật cả hai biến. Refresh token cũ bị thu hồi. Reuse token cũ trả `401` và thu hồi cả family; sau khi thử replay, cần đăng nhập lại để tạo family mới.

Để test expiry nhanh, chỉ ở môi trường dev đặt `JWT_ACCESS_EXPIRES_IN=1m`, restart API, đăng nhập và đợi hơn một phút. Gọi `/api/auth/me` phải nhận `401`; gọi refresh để có access token mới. Khôi phục `1h` sau khi test.

`POST {{base_url}}/api/auth/logout`, gửi cả `Authorization: Bearer {{access_token}}` và body:

```json
{ "refresh_token": "{{refresh_token}}" }
```

Logout trả `204`; gọi `/api/auth/me` bằng access token cũ hoặc refresh bằng refresh token cũ phải bị từ chối (`401`).

### 5. Tạo Agent, credential và Agent JWT

Đăng nhập bằng Admin rồi gọi `POST {{base_url}}/api/agents`:

```json
{ "name": "Postman test agent", "agentId": "postman-test-agent", "intervalSeconds": 30 }
```

Gửi Bearer Admin trong Authorization. Trong Tests, lưu credentials một lần:

```javascript
const body = pm.response.json();
pm.environment.set("agent_db_id", body.id);
pm.environment.set("agent_id", body.agentId);
pm.environment.set("monitoring_token", body.credentials.monitoring_token);
pm.environment.set("log_token", body.credentials.log_token);
```

Đổi Monitoring credential lấy JWT bằng `POST {{base_url}}/api/agent/auth`:

```json
{ "agent_id": "{{agent_db_id}}", "token": "{{monitoring_token}}", "agent_type": "monitoring-agent" }
```

Ở Tests, `pm.environment.set("agent_access_token", pm.response.json().access_token)`. Để đổi Log credential, gửi `agent_id: "{{agent_id}}"`, `token: "{{log_token}}"`, `agent_type: "log-agent"` và lưu vào `log_access_token`. Dùng nhầm credential hoặc `agent_type` phải trả `401`.

### 6. Gửi Monitoring data và Log

`POST {{base_url}}/api/monitoring/heartbeat` với Bearer `{{agent_access_token}}`:

```json
{
  "agentId": "{{agent_db_id}}",
  "metrics": {
    "sampledAt": "2026-11-25T02:00:00.000Z",
    "memory": { "usedBytes": 40, "totalBytes": 100, "usagePercent": 40 },
    "cpu": { "usagePercent": 12.5 },
    "disks": [{ "mount": "/", "usedBytes": 25, "totalBytes": 100, "usagePercent": 25 }],
    "trafficSourceStatus": "not_configured",
    "traffic": null
  }
}
```

Thay `sampledAt` bằng thời điểm hiện tại (backend chấp nhận độ lệch tối đa 5 phút); thành công trả `202`.

`POST {{base_url}}/api/logs/ingest` với Bearer `{{log_access_token}}`:

```json
{
  "event": {
    "event_id": "postman-log-event-001",
    "agent_id": "{{agent_id}}",
    "hostname": "test-host",
    "timestamp": "2026-11-25T02:00:00.000Z",
    "source": "application",
    "level": "INFO",
    "service": "postman",
    "message": "Test Log from Postman"
  }
}
```

Thay `timestamp` bằng thời điểm hiện tại. Thành công trả `202`; có thể kiểm tra bằng Admin qua `GET /api/logs?agentId={{agent_id}}`. HTTP ingest là endpoint riêng; TCP JSON Lines Log Receiver vẫn chạy port `5001`.

### 7. Rotate/revoke Agent token

Admin gọi `POST {{base_url}}/api/agents/{{agent_db_id}}/credentials/rotate`, lưu hai credential mới an toàn. JWT Agent cũ bị từ chối ở request kế tiếp; xóa Agent cũng thu hồi credential/JWT.

## Cài Monitoring Agent trên máy chủ website

Agent là tiến trình riêng cần chạy trên từng máy chủ muốn đo RAM, CPU hoặc Disk. Agent gửi heartbeat và metrics định kỳ bằng HTTPS về backend trung tâm. Backend lưu số liệu 30 ngày khi dùng MongoDB; chế độ RAM chỉ lưu tạm đến lần khởi động lại.

### 1. Cấp Agent và lấy credential riêng

Đăng nhập bằng Admin rồi tạo Agent qua API. Ví dụ PowerShell:

```powershell
$credential = Get-Credential
$login = Invoke-RestMethod -Method Post `
  -Uri "https://monitor.example.com/api/auth/login" `
  -ContentType "application/json" `
  -Body (@{
    username = $credential.UserName
    password = $credential.GetNetworkCredential().Password
  } | ConvertTo-Json)

$agent = Invoke-RestMethod -Method Post `
  -Uri "https://monitor.example.com/api/agents" `
  -Headers @{ Authorization = "Bearer $($login.tokens.access_token)" } `
  -ContentType "application/json" `
  -Body (@{
    name = "web-prod-01"
    agentId = "web-prod-01"
    intervalSeconds = 30
  } | ConvertTo-Json)

$monitoringToken = $agent.credentials.monitoring_token
$logToken = $agent.credentials.log_token
$agent | Select-Object id, agentId
```

Hai credential chỉ trả về một lần khi tạo Agent. Lưu riêng `monitoringToken` và `logToken` bằng secret store của hệ điều hành; không echo, commit, ghi log hoặc chia sẻ. Dùng `monitoringToken` cho Monitoring Agent, `logToken` cho Log Agent. `GET /api/agents` xem trạng thái; `GET /api/agents/<id>/metrics?range=1d` đọc metrics; `POST /api/agents/<id>/credentials/rotate` cấp lại cả hai credential và thu hồi JWT cũ; `DELETE /api/agents/<id>` thu hồi Agent.

Admin cũng có thể mở **Thêm website → Máy LAN** trong dashboard để đăng ký Agent. Nhập tên máy và mã Agent duy nhất; có thể dùng IPv4 LAN làm mã cho dễ nhận diện. IPv4 này chỉ là mã Agent, không phải địa chỉ kết nối: Agent trên máy chủ động gửi dữ liệu tới backend HTTPS. Giao diện sẽ hiển thị cấu hình Monitoring Agent một lần. Sau khi Agent kết nối, CPU/RAM/Disk mới nhất được hiển thị ở trang **Nhật ký Log**. Trong mục **Chọn máy giám sát Log**, chỉ Agent được tích chọn mới gửi Log lên server; khi bỏ chọn, Log được giữ trong hàng đợi cục bộ trên máy và gửi bù khi bật lại.

### 2. Cài và chạy trên máy chủ cần theo dõi

Sao chép thư mục `agent/` của dự án sang máy chủ website, cài Node.js 20.19+ hoặc 22.12+, rồi chạy `npm install` trong thư mục đó. Cấu hình các biến môi trường sau bằng cơ chế quản lý secret của hệ điều hành/dịch vụ:

```dotenv
MONITORING_API_URL=https://monitor.example.com
MONITORING_AGENT_ID=<agent-database-id>
MONITORING_AGENT_TOKEN=<monitoring-token>
MONITORING_INTERVAL_SECONDS=30
```

Chạy thử bằng `npm start` trong thư mục `agent/`. Khi vận hành lâu dài, cấu hình tiến trình này chạy như Windows Service, systemd service hoặc dịch vụ quản lý tiến trình tương ứng. Backend phải có chứng thư TLS hợp lệ và truy cập được từ máy chủ Agent; Agent từ chối gửi dữ liệu tới backend dùng HTTP. Không mở cổng Agent ra Internet.

Log Agent Python dùng cùng `agent_id` (giá trị `agentId` do Admin chọn), `log_token`, `auth_url` HTTPS trỏ tới `/api/agent/auth`, và địa chỉ/cổng TCP Log Receiver. Đặt config trong `/etc/log-agent/config.json` và giới hạn quyền đọc file cho user chạy Agent. Agent đổi log credential lấy JWT trước khi TCP auth; frame JSON Lines và TCP port hiện tại không đổi.

Agent gửi RAM, CPU và danh sách phân vùng Disk. `GET /api/agents` xác định Agent là `ONLINE` khi heartbeat còn mới (trong vòng 3 chu kỳ cấu hình), nếu không là `OFFLINE`. Trạng thái này độc lập với trạng thái website `UP`/`DOWN`: máy Agent mất kết nối không tự đổi trạng thái website, và website DOWN không đồng nghĩa Agent OFFLINE.

### 3. Tích hợp Traffic với Express (tùy chọn)

Agent độc lập không thể tự suy ra request của ứng dụng. Với Express, sao chép `agent/express-metrics.js` vào dự án website, cài middleware **trước các route ứng dụng** và đặt cùng một token bí mật trên ứng dụng và Agent:

```js
import { createExpressMetricsMiddleware } from './express-metrics.js';

app.use(createExpressMetricsMiddleware({
  token: process.env.MONITORING_TRAFFIC_TOKEN,
}));
```

Đặt `MONITORING_TRAFFIC_TOKEN` trong môi trường Express và trên Agent; đặt URL nội bộ/loopback của endpoint trên Agent:

```dotenv
MONITORING_TRAFFIC_URL=http://127.0.0.1:3000/__monitoring/metrics
MONITORING_TRAFFIC_TOKEN=<secret-rieng-cho-nguon-traffic>
```

Endpoint metrics chỉ trả dữ liệu cho kết nối loopback có đúng Bearer token. Middleware tính RPS, request đồng thời, tỷ lệ phản hồi HTTP 4xx/5xx và độ trễ từ request đã hoàn tất trong cửa sổ 60 giây; P95 là `null` khi chưa có mẫu. Request endpoint metrics không tự tính vào số liệu. Nếu chưa tích hợp nguồn Traffic, Agent vẫn gửi RAM/CPU/Disk với `trafficSourceStatus: "not_configured"`; nếu endpoint lỗi, trạng thái là `"unavailable"` và lỗi được ghi vào log Agent. Với Nginx/Apache hoặc ứng dụng khác, cần nối Agent tới log/API metrics của dịch vụ đó; không dùng số liệu kiểm tra URL thay cho Traffic thực.

Backend chỉ nhận metrics từ Monitoring Agent JWT hợp lệ, kiểm tra dữ liệu và thời điểm mẫu; API quản trị `GET /api/agents/:id/metrics?range=1d` trả lịch sử mẫu.
