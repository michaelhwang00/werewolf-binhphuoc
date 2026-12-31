/* Vai trò: phần chữ cho người chơi đọc. Luật thật sự chạy ở supabase/functions/masoi/index.ts.
 * Sửa tên vai hoặc số lá tối đa thì sửa cả hai nơi.
 *   side: phe (village, wolf, jester); max: số lá tối đa; short: một câu; how: cách chơi
 */
export const ROLES = {
  villager: { name: 'Dân Làng', side: 'village', max: 16,
    short: 'Không có năng lực, chỉ có lá phiếu và khả năng suy luận.',
    how: 'Ban đêm bạn chọn người mình nghi nhất (chỉ để tính giải "Linh cảm nhạy nhất", không ảnh hưởng ván chơi). Ban ngày thảo luận và bỏ phiếu loại Sói.' },
  seer: { name: 'Tiên Tri', side: 'village', max: 1,
    short: 'Mỗi đêm soi một người để biết có phải Sói không.',
    how: 'Kết quả hiện ngay sau khi chọn. Kẻ Phản Bội và Bán Sói chưa hóa sói đều soi ra "không phải Sói". Lộ vai quá sớm thì dễ bị cắn ngay đêm sau.' },
  guard: { name: 'Bảo Vệ', side: 'village', max: 1,
    short: 'Mỗi đêm che chở một người khỏi bị Sói cắn.',
    how: 'Không đỡ được thuốc độc của Phù Thủy. Mặc định không được bảo vệ cùng một người hai đêm liền.' },
  witch: { name: 'Phù Thủy', side: 'village', max: 1,
    short: 'Có 1 bình cứu và 1 bình độc, mỗi bình dùng một lần cả ván.',
    how: 'Sau khi Sói chọn xong, bạn được biết ai bị cắn và quyết định cứu hay không. Bình độc loại một người bất kỳ. Có thể dùng cả hai trong cùng một đêm.' },
  hunter: { name: 'Thợ Săn', side: 'village', max: 1,
    short: 'Khi bị loại, được bắn một phát kéo theo một người.',
    how: 'Bị loại theo cách nào cũng được bắn, trừ khi rời trận. Có thể chọn không bắn.' },
  cupid: { name: 'Thần Tình Yêu', side: 'village', max: 1,
    short: 'Đêm đầu ghép hai người thành một cặp đôi.',
    how: 'Một người bị loại thì người kia ra đi theo. Cặp đôi gồm một Sói và một người không phải Sói chỉ thắng khi họ là hai người cuối cùng còn sống. Bạn được chọn chính mình.' },
  elder: { name: 'Già Làng', side: 'village', max: 1,
    short: 'Sống sót qua lần bị Sói cắn đầu tiên.',
    how: 'Chỉ chống được một lần Sói cắn. Thuốc độc, phát bắn và phiếu bầu vẫn loại bạn như bình thường.' },
  fool: { name: 'Chàng Ngốc', side: 'village', max: 1,
    short: 'Bị làng bỏ phiếu loại thì lật bài và được tha.',
    how: 'Sau khi lật bài, bạn vẫn sống và được nói nhưng mất quyền bỏ phiếu, và làng không thể đề cử bạn nữa. Sói vẫn cắn được bạn.' },
  cursed: { name: 'Bán Sói', side: 'village', max: 1,
    short: 'Là dân, nhưng bị Sói cắn thì hóa thành Sói.',
    how: 'Bị cắn mà không được che chở hay cứu, bạn không chết mà gia nhập phe Sói từ đêm sau. Trước đó Tiên Tri soi ra "không phải Sói".' },
  wolf: { name: 'Ma Sói', side: 'wolf', max: 6,
    short: 'Mỗi đêm cùng bầy chọn một người để cắn.',
    how: 'Bạn thấy đồng bọn và lựa chọn của nhau, có khung chat riêng ban đêm. Người nhận nhiều phiếu của bầy nhất sẽ bị cắn, bằng phiếu thì chọn ngẫu nhiên.' },
  cub: { name: 'Sói Con', side: 'wolf', max: 1,
    short: 'Khi bị loại, đêm kế tiếp bầy Sói được cắn hai người.',
    how: 'Chơi như Ma Sói bình thường. Làng loại được Sói Con thì nên chuẩn bị cho một đêm nguy hiểm.' },
  minion: { name: 'Kẻ Phản Bội', side: 'wolf', max: 1,
    short: 'Là người, nhưng thắng cùng phe Sói.',
    how: 'Bạn biết ai là Sói, còn Sói không biết bạn. Tiên Tri soi bạn ra "không phải Sói". Khi mọi con Sói đã bị loại, bạn thua.' },
  jester: { name: 'Chú Hề', side: 'jester', max: 1,
    short: 'Thắng một mình nếu bị làng bỏ phiếu loại.',
    how: 'Bị Sói cắn, bị bắn hay trúng độc đều không tính. Hãy tỏ ra đáng nghi vừa đủ để làng dồn phiếu vào bạn.' }
};

/* Thứ tự hiển thị trong bộ vai */
export const ORDER = ['wolf', 'cub', 'minion', 'seer', 'guard', 'witch', 'hunter', 'cupid', 'elder', 'fool', 'cursed', 'jester', 'villager'];

export const MAX_PLAYERS = 16;
export const MIN_PLAYERS = 5;
