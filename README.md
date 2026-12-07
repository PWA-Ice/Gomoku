# Gomoku Garden PWA

Ứng dụng tĩnh HTML/CSS/Vanilla JavaScript ES Modules, Supabase JS CDN và GitHub Pages. Không cần Node.js, npm hay bundler.

## 1. Cấu hình Supabase

1. Tạo project tại https://supabase.com.
2. Mở SQL Editor, dán và chạy toàn bộ `schema.sql`.
3. Trong Authentication > URL Configuration, thêm URL GitHub Pages vào Site URL và Redirect URLs.
4. Mở `config.js`, điền Project URL và **anon/public key**. Không bao giờ dùng `service_role` key trong frontend.
5. Authentication > Providers > Email: cấu hình xác nhận email theo nhu cầu.
6. Database > Replication: bật Realtime cho `matches`, `room_invites`, `rematch_requests`.
7. Storage: bucket `avatars` được tạo từ SQL; kiểm tra policy bucket.
8. Tạo tài khoản admin bình thường, sau đó chạy:
   `update public.profiles set role='admin' where email='email-cua-ban@example.com';`

## 2. Chạy và deploy

- Mở thư mục bằng VS Code và chạy Live Server (không mở trực tiếp `file://`).
- Hoặc đẩy toàn bộ thư mục lên GitHub repository.
- GitHub: Settings > Pages > Deploy from a branch > chọn `main` và `/ (root)`.
- PWA cần HTTPS; GitHub Pages đáp ứng điều kiện này.
- Hai biểu tượng `icon-192.png` và `icon-512.png` đã nằm cùng cấp với `index.html`.

## 3. Tính năng và quy tắc

- Khách chơi cùng thiết bị và đấu AI không cần đăng nhập, không cộng điểm.
- Tính năng online yêu cầu tài khoản Supabase.
- Thắng online +10 điểm và +1 thắng; thua +1 thua, không trừ điểm.
- Mỗi lượt online có deadline 45 giây; RPC `make_move` và `expire_turn` khóa hàng `matches` bằng `FOR UPDATE`.
- Hoàn tác tối đa hai lần theo từng người chơi; RPC chỉ cho hoàn tác nước đi gần nhất của chính người gọi.
- Admin được gán thủ công từ SQL Editor. Không cho client tự nâng role.

## 4. Các lưu ý đồng bộ và giới hạn cần kiểm thử trước production

- **Race condition:** `make_move`, `expire_turn`, `undo_move`, `resign_match` khóa hàng trận bằng `SELECT ... FOR UPDATE`; PostgreSQL tuần tự hóa cập nhật. Không tin dữ liệu bàn cờ do client gửi.
- **Timeout:** đồng hồ giao diện chỉ hiển thị. RPC `expire_turn` kiểm tra `turn_deadline` ở server nên nhiều client gọi cùng lúc không làm mất nhiều lượt. Nên bổ sung cron/Edge Function nếu cần tự chuyển lượt ngay cả khi cả hai người đều đóng trình duyệt.
- **Rời phòng / mất mạng:** Presence client-side không phải bằng chứng tuyệt đối về trạng thái online; khi mất mạng đột ngột có thể cần TTL/heartbeat server để dọn trạng thái. Hiện trạng thái online được cập nhật khi đăng nhập và unload, chưa có heartbeat nền.
- **Đấu lại:** bản schema tạo trận mới khi đồng ý. Phần UI realtime cần triển khai/kiểm thử kỹ việc chuyển cả hai client sang `match_id` mới trước khi phát hành.
- **Tạo hồ sơ:** trigger `handle_new_user` tạo profile tự động. Nếu bật xác nhận email, profile có thể tồn tại trước khi người dùng có session; sau khi xác nhận hãy đăng nhập.
- **ID game:** unique constraint ở database là lớp bảo vệ cuối cùng; kiểm tra phía client chỉ để báo lỗi sớm.
- **RLS:** xem lại policy theo yêu cầu riêng trước khi mở rộng. Các thao tác nhạy cảm phải đi qua RPC có kiểm tra quyền.
- **AI:** AI chạy cục bộ trong trình duyệt; độ khó hiện tại dùng heuristic đánh giá tấn công/phòng thủ, không phải engine tìm kiếm sâu.
- **Tương thích PWA:** Service Worker chỉ hoạt động qua HTTPS hoặc localhost. iOS Safari cài qua Chia sẻ > Thêm vào màn hình chính.

## 5. Ghi chú triển khai

Đây là bộ mã nền tảng chạy trực tiếp và có luồng UI/SQL rõ ràng. Trước khi công bố rộng rãi, cần chạy kiểm thử hai tài khoản thật trên hai trình duyệt/thiết bị, đặc biệt các luồng lời mời, ghép ngẫu nhiên, timeout, undo, draw và rematch. Các tính năng realtime phụ thuộc việc bật replication và cấu hình email/Auth đúng.
