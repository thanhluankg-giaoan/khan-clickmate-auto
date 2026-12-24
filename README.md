# Khan ClickMate desktop

Ứng dụng Electron mở Khan Academy trong một cửa sổ riêng. ClickMate + QuizPeek chạy ở BrowserView độc lập bên trái, còn Khan Academy ở bên phải; vì hai vùng là hai webContents riêng, thanh công cụ vẫn hiển thị và giữ trạng thái trong lúc trang Khan Academy tải lại hoặc điều hướng. Lệnh từ thanh bên được chuyển qua IPC tới nội dung Khan Academy. Khi thời gian chờ mỗi câu kết thúc, QuizPeek quét nội dung câu hỏi, lựa chọn, ô nhập và hình ảnh; Google AI Studio phân tích/giải đáp, còn ClickMate xử lý thao tác nhập, chọn hoặc kéo-thả phù hợp. Với bảng so sánh nhiều hàng như phân loại số nhỏ hơn/lớn hơn một mốc, QuizPeek đọc số ở từng hàng, so sánh với mốc và chọn radio đúng ở từng dòng. Thanh công cụ cuộn độc lập và có thể thu gọn để mở rộng vùng học. QuizPeek gửi lựa chọn, ô nhập, thẻ kéo và vùng thả để xử lý câu hỏi kéo-thả nhiều bước; thao tác kéo trên desktop và extension được gửi dưới dạng sự kiện chuột thật để widget nhận đúng thao tác giữ-kéo-thả. Nếu mô hình chỉ trả đáp án, ứng dụng có thể ánh xạ đáp án đó thành thao tác thẻ và tự giải các bài giá trị hàng có nghiệm duy nhất. Với bài trục số yêu cầu số nhỏ nhất làm tròn đến hàng chục, ứng dụng dò chuỗi nhãn số liên tiếp trong toàn vùng câu hỏi, tìm chấm xanh và kéo tới tọa độ vạch đích. Với bài trục số hỏi nhiều mức làm tròn, ứng dụng nội suy giá trị điểm từ trục ngang hoặc dọc và điền một kết quả cho mỗi ô; không sao chép đáp án đầu tiên vào các ô còn lại. Với dạng yêu cầu di chuyển chấm xanh tới một số cụ thể, ứng dụng nội suy vị trí số giữa các nhãn trục (kể cả khi chỉ có hai nhãn mốc), kéo chấm tới đó và tính đáp án làm tròn từ số nêu trong đề; nếu chấm đã ở đúng vị trí thì bỏ qua thao tác kéo nhưng vẫn điền ô trả lời. Ứng dụng nhận thêm các ô số nhập dạng tel/numeric và không báo hoàn thành nếu đã kéo chấm nhưng chưa nhận diện được ô làm tròn. Khi nút "Xem lại và giao bài" (3.png) xuất hiện sau câu trả lời sai, ứng dụng ưu tiên bấm nút này ngay, không chờ hết thời gian câu hỏi; nhận diện cả nhãn văn bản nằm cạnh biểu tượng. Ứng dụng ưu tiên locale tiếng Việt và mở miền `vi.khanacademy.org`; ứng dụng và extension chuẩn hóa các liên kết Khan Academy sang giao diện tiếng Việt.

Thời gian chờ mặc định là 5 giây mỗi câu và có thể điều chỉnh trong giao diện. Nội dung câu hỏi, ảnh và sơ đồ được thu thập song song; danh sách model khả dụng được lưu tạm để không phải truy vấn lại sau mỗi câu. QuizPeek giữ vị trí ô nhập trong nội dung trích xuất để phân biệt ô trống là thừa số hay kết quả; phép nhân chỉ được điền khi thay số vào cho hai vế bằng nhau. Diện tích hình thang được tính cục bộ khi nhận diện đủ hai đáy và chiều cao từ ba nhãn trong sơ đồ; nét đứt thẳng đứng có dấu góc vuông được xem là chiều cao, còn hai nhãn ở hai đầu là độ dài đáy. Kết quả giữ phần thập phân và từ chối nhãn đơn vị không nhất quán. Với bài diện tích khác, QuizPeek tính lại biểu thức số AI cung cấp; nếu không có biểu thức đầy đủ để xác minh, ứng dụng không tự điền đáp án có thể đã bị làm tròn. Các câu tách hàng chục/đơn vị cũng được giải cục bộ khi có đủ dữ liệu; dạng dựng đường vuông góc được xử lý cục bộ khi nhận diện được đường nét đứt cùng hai điểm đen và hai điểm kéo màu xanh. Câu phân loại tứ giác, khối hàng chục, ước lượng khối lượng và so sánh gấp nhiều lần dùng hướng dẫn theo dạng bài thay vì đáp án cố định từ ảnh mẫu.

Với dạng bài yêu cầu tìm số tự nhiên lớn nhất hoặc nhỏ nhất có thể làm tròn thành một giá trị, ứng dụng tính khoảng số nguyên thỏa mãn quy tắc làm tròn (ví dụ làm tròn gần nhất đến hàng chục thành 20 thì khoảng là 15–24), sau đó định vị điểm tương ứng trên trục số và kéo điểm xanh tới đó.

Với dạng trắc nghiệm chọn đoạn trục số biểu diễn khoảng làm tròn, ứng dụng tính hai đầu mút (ví dụ làm tròn đến hàng trăm thành 500 thì chọn đoạn 450–549), so sánh nhãn được tô màu ở từng phương án và chọn phương án khớp; không kích hoạt công cụ Vẽ.

Các nút thao tác có nhãn như "Xem lại và giao bài" được nhận diện theo chữ trong nút hoặc nhãn trợ năng gần đó; ClickMate bỏ qua công cụ Vẽ/toolbar để tránh bấm nhầm. Nút được bấm bằng sự kiện chuột thật qua CDP thay vì chỉ gọi sự kiện DOM tổng hợp; nếu không bấm được, ClickMate hiển thị rõ lỗi.

## Chạy trên Windows

1. Cài Node.js bản LTS.
2. Mở PowerShell tại thư mục dự án.
3. Chạy `npm install` lần đầu.
4. Chạy `npm start` để mở ứng dụng.

Giao diện Khan Academy mặc định được thu phóng còn 80% để hiển thị được nhiều nội dung câu hỏi và đáp án hơn. Có thể dùng `Ctrl` + `+` hoặc `Ctrl` + `-` để điều chỉnh mức thu phóng.

## Tạo bộ cài EXE

Chạy `npm install`, sau đó `npm run build:win`. Bộ cài Windows 64-bit sẽ được tạo trong thư mục `release` với tên dạng `Khan-ClickMate-Setup-1.0.57-x64.exe`. Biểu tượng ứng dụng, shortcut và bộ cài dùng hình `assets/app.ico`.

## Cập nhật ứng dụng

Ứng dụng kiểm tra GitHub Releases khi khởi động và định kỳ mỗi 6 giờ, tự tải phiên bản mới rồi hỏi người dùng khởi động lại để cài đặt. Phiên bản 1.0.57 nhận diện bảng so sánh theo radio/checkbox có ngữ nghĩa hoặc theo các vòng tròn lựa chọn hiển thị; khi chưa xác nhận được thao tác, QuizPeek dừng thay vì báo hoàn tất sai. Các bản phát hành sau khi cài 1.0.52 sẽ cập nhật trực tiếp lên bản đang cài, không cần gỡ ứng dụng. Bản 1.0.51 chưa có trình cập nhật, vì vậy cần cài 1.0.52 một lần từ bộ cài phát hành đầu tiên.

Mỗi lần phát hành, tăng `version` trong `package.json`, sau đó chạy `npm run publish:win` với biến môi trường `GH_TOKEN` chứa token GitHub có quyền ghi vào repository này. Electron Builder sẽ tạo và tải installer cùng metadata cần cho updater lên GitHub Release. Không lưu token trong mã nguồn. Chỉ phát hành installer và metadata cập nhật; tài khoản, API key và dữ liệu cá nhân vẫn được lưu riêng trên từng máy.

Extension Chrome cần được tải lại sau khi cập nhật `manifest.json`; Chrome sẽ yêu cầu xác nhận quyền `debugger` để gửi thao tác kéo-thả thật trên Khan Academy.

Danh sách tài khoản, Google AI Studio API key và thời gian mỗi câu được tự lưu khi chỉnh sửa. Khóa được gửi qua header `x-goog-api-key`. Nếu đang chạy dở, ứng dụng ghi nhớ tài khoản hiện tại và địa chỉ bài học để tiếp tục ở đúng tài khoản khi mở lại. Ứng dụng desktop mã hóa trạng thái bằng kho lưu trữ an toàn của hệ điều hành; extension lưu trong `chrome.storage.local` của hồ sơ trình duyệt. Nếu xóa dữ liệu hồ sơ Chrome thì dữ liệu extension cũng bị xóa. Ứng dụng chỉ cho phép điều hướng tới các trang HTTPS thuộc Khan Academy.
