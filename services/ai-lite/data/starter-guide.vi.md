# Hướng dẫn Dịch vụ Sinh viên SmartQueue (Bản Lite)

- Mã tài liệu: SQ-KB-STUDENT-GUIDE
- Phiên bản: 1.0-lite

## 1. Giới thiệu hệ thống SmartQueue

SmartQueue là hệ thống lấy số thứ tự trực tuyến và đặt lịch hẹn trước dành cho sinh viên tại các phòng ban hỗ trợ của trường. Sinh viên có thể xem trạng thái quầy, lấy số xếp hàng, đặt lịch hẹn theo khung giờ, theo dõi tiến độ phục vụ theo thời gian thực tại mục Hàng đợi của tôi (My Queue) và Lịch hẹn của tôi (My Appointments).

## 2. Danh sách phòng ban và dịch vụ chính

Hệ thống hỗ trợ 5 phòng ban với địa điểm tiếp nhận cụ thể:
- Khoa Đào tạo Chất lượng cao (FAE) - Phòng F1-309: Tư vấn chương trình học (Program Consultation), Hướng dẫn đăng ký học phần (Course Registration Guidance), Hỗ trợ giấy tờ thực tập (Internship Document Support), Tư vấn điều kiện tốt nghiệp (Graduation Requirement Consultation).
- Phòng Đào tạo (Academic Affairs Office) - Phòng A1-201 / A1-202: Xin cấp bảng điểm (Transcript Request), Xin giấy xác nhận đang là sinh viên (Student Confirmation), Điều chỉnh thông tin hồ sơ học vụ (Information Correction), Giải quyết vấn đề môn học/học phần (Course-related Support).
- Phòng Công tác Sinh viên (Student Affairs Office) - Phòng A1-203 / A1-204: Tư vấn học bổng (Scholarship Consultation), Hỗ trợ chính sách sinh viên (Student Policy Support), Cập nhật hồ sơ công tác sinh viên (Student Profile Update), Xác nhận tham gia hoạt động sinh viên (Student Activity Confirmation).
- Phòng Kế hoạch Tài chính (Finance & Accounting Office) - Phòng A1-102: Tra cứu học phí (Tuition Fee Inquiry), Xác nhận đã thanh toán học phí (Tuition Payment Confirmation), Xác nhận hoàn tất nghĩa vụ tài chính / công nợ (Financial Clearance), Điều chỉnh sai sót hóa đơn (Billing Correction). Lưu ý phòng không xử lý thanh toán trực tuyến trên SmartQueue.
- Trạm Y tế (Medical Station) - Khu B: Tư vấn sức khỏe thông thường (Health Consultation), Hướng dẫn bảo hiểm y tế (Health Insurance Guidance), Hỗ trợ giấy tờ y tế (Medical Document Support), Hướng dẫn khám sức khỏe (Health Check Guidance).

## 3. Giờ làm việc mặc định

Các phòng ban làm việc từ Thứ 2 đến Thứ 6 theo giờ Việt Nam (trừ ngày lễ hoặc ngày được cấu hình nghỉ):
- Buổi sáng: 07:30 - 11:30.
- Nghỉ trưa: 11:30 - 13:00 (không xếp lịch và không gọi số trong giờ nghỉ trưa).
- Buổi chiều: 13:00 - 16:30.

## 4. Quy trình lấy số hàng đợi trực tuyến

Để lấy số xếp hàng trực tuyến (walk-in queue):
- Sinh viên đăng nhập, chọn phòng ban đang mở nhận số (không bị tạm dừng), chọn một hoặc nhiều dịch vụ cần thực hiện trong cùng một phòng và gửi yêu cầu.
- Mỗi sinh viên chỉ được giữ tối đa 1 lượt đang hoạt động (trạng thái waiting, called hoặc serving) trên toàn bộ các phòng ban.
- Số thứ tự được cấp tăng dần theo từng phòng ban và theo ngày làm việc.
- Sinh viên chỉ có thể tự hủy lượt khi vé đang ở trạng thái waiting (đang chờ). Khi đã được gọi (called) hoặc đang phục vụ (serving), cần liên hệ nhân viên quầy nếu muốn hủy.
- Nếu sinh viên không có mặt khi được gọi, nhân viên có thể đánh dấu vắng mặt (no_show); vé không còn hiệu lực và sinh viên có thể lấy số mới hoặc đặt lịch mới.

## 5. Quy trình đặt lịch hẹn trước

Để đặt lịch hẹn trước (Appointment Booking):
- Một lịch hẹn áp dụng cho một hoặc nhiều dịch vụ trong cùng một phòng ban, tổng thời lượng dự kiến bằng tổng thời lượng của các dịch vụ đã chọn.
- Sinh viên có thể đặt lịch từ hôm nay đến tối đa 30 ngày tới, vào các ngày làm việc của phòng.
- Các khung giờ bắt đầu cách nhau mỗi 15 phút (ví dụ 07:30, 07:45, 08:00...) và toàn bộ thời lượng dịch vụ phải nằm trọn trong ca sáng hoặc ca chiều trước giờ đóng cửa.
- Hệ thống tự động tạo vé hàng đợi liên kết vào khoảng 5 phút trước giờ hẹn bắt đầu.
- Sinh viên có thể tự hủy lịch hẹn đã xác nhận trước giờ hẹn bắt đầu; nếu vé liên kết đã được tạo ở trạng thái waiting, hủy lịch sẽ giải phóng khung giờ đã đặt.

## 6. Quy định tự động hủy cuối ngày

Vào giờ đóng cửa cuối ngày (theo giờ Việt Nam), tất cả các vé ở trạng thái waiting hoặc called và các lịch hẹn quá giờ chưa vào hàng đợi sẽ được hệ thống tự động hủy với lý do end_of_day. Các lượt đang phục vụ (serving) vẫn tiếp tục được hoàn tất bình thường.

## 7. Đăng nhập và quên mật khẩu

- Sinh viên có thể đăng nhập bằng mật khẩu tài khoản trường hoặc nhấn Tiếp tục với Google (Continue with Google) trên trang Đăng nhập.
- Tài khoản nhân viên (staff) và quản trị viên (admin) đăng nhập bằng mật khẩu nội bộ.
- Khi quên mật khẩu, sinh viên hoặc nhân viên gửi yêu cầu Quên mật khẩu trên màn hình đăng nhập để quản trị viên xác minh danh tính và cấp lại mật khẩu mới.
