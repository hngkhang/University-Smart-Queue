# Hướng dẫn Deploy toàn bộ lên Render Free

Tài liệu này hướng dẫn deploy trọn bộ **Frontend + Backend + AI Service siêu nhẹ (`ai-lite`)** của SmartQueue lên **Render gói Free (0đ)** chỉ với 1 file Blueprint [`render.yaml`](../render.yaml).

## Kiến trúc trên Render Free

| Service trên Render | Loại | Thư mục gốc | Vai trò |
| --- | --- | --- | --- |
| `smart-queue-ai` | Web Service (`node`, Free) | `services/ai-lite` | Dịch vụ AI siêu nhẹ (~40 MB RAM) + Vector Store lưu trên MongoDB Atlas. Tự nạp sẵn tài liệu hướng dẫn tiếng Việt mẫu khi khởi động để chatbot dùng được ngay dù chưa có `GEMINI_API_KEY`. |
| `smart-queue-backend` | Web Service (`node`, Free) | `backend` | API Express + Socket.IO WebSocket. Cấu hình `AI_MODE=auto`: tự dùng `ai-lite` khi chưa có `GEMINI_API_KEY`, và tự chuyển sang Gemini RAG ngay khi bạn thêm `GEMINI_API_KEY`. |
| `smart-queue-frontend` | Static Site (`static`, Free) | `frontend` | React + Vite build tĩnh, tự nối `VITE_API_ORIGIN` từ `smart-queue-backend` và cấu hình rewrite SPA `/* -> /index.html`. |

> **Cơ sở dữ liệu:** Render Free không cấp MongoDB miễn phí, nên dùng **MongoDB Atlas M0 (Free trọn đời 512 MB)** cho cả `backend` lẫn `smart-queue-ai`.

---

## Bước 1: Chuẩn bị MongoDB Atlas Free (M0)

1. Tạo cluster **M0 Free** trên MongoDB Atlas.
2. Trong mục **Network Access**, thêm `0.0.0.0/0` (cho phép Render Free kết nối vì IP động).
3. Tạo Database User và lấy chuỗi kết nối dạng:
   `mongodb+srv://<user>:<password>@<cluster>.mongodb.net/smart_queue?retryWrites=true&w=majority`
4. (Nếu DB mới trắng) Nạp dữ liệu mẫu phòng ban & tài khoản từ máy local bằng hướng dẫn trong `backend/manual-data/README.md`.

---

## Bước 2: Deploy bằng Render Blueprint (`render.yaml`)

1. Push toàn bộ code (bao gồm `render.yaml` và `services/ai-lite/`) lên GitHub.
2. Đăng nhập [Render Dashboard](https://dashboard.render.com/) -> chọn **New +** -> **Blueprint**.
3. Chọn repository GitHub của bạn; Render tự đọc `render.yaml` và hiển thị 3 service + nhóm biến môi trường `smart-queue-shared`.
4. Nhập các biến được yêu cầu lúc tạo Blueprint:
   - **`MONGODB_URI`** (trong group `smart-queue-shared`): dán chuỗi MongoDB Atlas ở Bước 1.
   - **`CLIENT_URL`** (trên `smart-queue-backend`): tạm nhập `https://smart-queue-frontend.onrender.com` (sẽ cập nhật URL chính xác ở Bước 3 nếu Render thêm hậu tố ngẫu nhiên).
   - **`GEMINI_API_KEY`**, **`GOOGLE_CLIENT_ID`**, **`GOOGLE_CLIENT_SECRET`**, **`GOOGLE_CALLBACK_URL`**: có thể **để trống** nếu muốn chạy ngay bản miễn phí hoàn toàn với AI Lite.
5. Bấm **Apply** / **Deploy Blueprint**.

> Lưu ý: Render tự sinh ngẫu nhiên `JWT_SECRET` và `AI_LITE_API_KEY` dùng chung giữa Backend và AI Service, đồng thời tự nối `AI_VECTOR_URL` và `VITE_API_ORIGIN`.

---

## Bước 3: Khớp CORS & kiểm tra hoạt động

1. Sau khi `smart-queue-frontend` build xong, sao chép URL thực tế của Frontend (ví dụ `https://smart-queue-frontend-xxxx.onrender.com`, **không có dấu `/` ở cuối**).
2. Vào `smart-queue-backend` -> **Environment** -> kiểm tra `CLIENT_URL` đã khớp đúng URL Frontend đó chưa; nếu khác, cập nhật lại rồi bấm **Save Changes** để backend restart.
3. Kiểm tra các endpoint:
   - AI Service: `https://<smart-queue-ai>.onrender.com/health` -> trả về `"status": "ok"`, `"storage": "mongodb"`, `"chunks": ...`.
   - Backend API: `https://<smart-queue-backend>.onrender.com/api/health` -> trả về `"status": "ok"`, `"database": "connected"`.
   - Backend AI readiness: `https://<smart-queue-backend>.onrender.com/api/ai/status` -> `"canChat": true`.
   - Mở Frontend và thử đăng nhập + hỏi chatbot (**Hỏi đáp thủ tục** hoặc **Hỗ trợ đặt lịch**).

---

## Bước 4: Nâng cấp tùy chọn (khi cần)

### Chuyển từ AI Lite sang Gemini RAG đầy đủ
1. Lấy API key miễn phí tại Google AI Studio.
2. Thêm `GEMINI_API_KEY` vào **Environment** của `smart-queue-backend`.
3. Đăng nhập quyền **Admin** trên web -> vào **Admin -> Tài liệu AI** (`/admin/knowledge`) -> tải lên file `.md` (ví dụ `KB-SmartQueue-Student-Service-Guide.vi.md`) để nạp vector 3072 chiều của Gemini vào `smart-queue-ai` (lưu bền vững trong MongoDB Atlas).

### Bật đăng nhập Google cho sinh viên
1. Trong Google Cloud Console (OAuth 2.0 Client ID), thêm Authorized Redirect URI:
   `https://<smart-queue-backend>.onrender.com/api/auth/google/callback`
2. Cập nhật trên `smart-queue-backend`:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_CALLBACK_URL=https://<smart-queue-backend>.onrender.com/api/auth/google/callback`

---

## Lưu ý khi chạy trên Render Free

- **Ngủ sau 15 phút không có truy cập:** Hai web service (`smart-queue-backend` và `smart-queue-ai`) sẽ sleep khi idle. Lần request đầu tiên sau khi ngủ mất khoảng 30–50 giây để đánh thức cả hai service; backend đã đặt `AI_VECTOR_TIMEOUT_MS=45000` để chờ `smart-queue-ai` kịp thức dậy.
- **Ổ đĩa tạm (ephemeral disk):** Tài liệu thay thế qua Admin (`/admin/knowledge`) nếu service restart sẽ giữ được phần **vector trong MongoDB Atlas**, nhưng file `.md` trên ổ đĩa backend sẽ reset về trạng thái rỗng/mặc định của container khi redeploy; có thể upload lại qua `/admin/knowledge` nếu cần đồng bộ hiển thị metadata file nguồn.
- **Realtime Socket.IO:** Chỉ chạy 1 instance trên Render Free là hoàn toàn phù hợp với kiến trúc event bus hiện tại của `backend`.
