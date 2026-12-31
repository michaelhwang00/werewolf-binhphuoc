/* Biểu tượng tự vẽ, nét khắc gỗ */
const S = 'fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"';
export const ICO = {
  villager: '<path d="M5 27Q24 0 43 27Q24 34 5 27Z" fill="currentColor"/><path d="M14 32Q15 43 24 43Q33 43 34 32" ' + S + '/>',
  seer: '<path d="M3 24Q24 4 45 24Q24 44 3 24Z" ' + S + '/><circle cx="24" cy="24" r="8" fill="currentColor"/>',
  guard: '<path d="M24 4L41 10V24Q41 37 24 44Q7 37 7 24V10Z" ' + S + '/><path d="M24 4L41 10V24Q41 37 24 44Z" fill="currentColor"/>',
  witch: '<path d="M18 5H30M21 5V17L9 37Q6 43 13 43H35Q42 43 39 37L27 17V5" ' + S + '/><path d="M14.5 30H33.5L38 38Q39 42 35 42H13Q9 42 10 38Z" fill="currentColor"/>',
  hunter: '<circle cx="24" cy="24" r="15" ' + S + '/><path d="M24 3V15M24 33V45M3 24H15M33 24H45" ' + S + '/><circle cx="24" cy="24" r="3.5" fill="currentColor"/>',
  cupid: '<path d="M24 41Q6 29 6 17Q7 8 15 8Q22 8 24 15Q26 8 33 8Q41 8 42 17Q42 29 24 41Z" fill="currentColor"/><path d="M4 42L12 34M4 35V42H11" ' + S + '/>',
  elder: '<path d="M12 18Q12 6 24 6Q36 6 36 18" ' + S + '/><path d="M11 20Q24 27 37 20Q37 36 24 45Q11 36 11 20Z" fill="currentColor"/><path d="M18 15V16M30 15V16" ' + S + '/>',
  fool: '<circle cx="24" cy="24" r="19" ' + S + '/><path d="M24 24Q27 21 24 19Q18 18 18 25Q19 32 26 31Q34 29 32 20Q29 12 20 13" ' + S + '/>',
  cursed: '<path d="M33 7A19 19 0 1 0 41 33A16 16 0 0 1 33 7Z" fill="currentColor"/><path d="M34 14L29 27M40 14L35 27M45 17L41 27" ' + S + '/>',
  wolf: '<path fill-rule="evenodd" d="M7 4L17 13H31L41 4L44 24L33 35L24 45L15 35L4 24ZM13 21L16 26L22 27ZM35 21L32 26L26 27Z" fill="currentColor"/>',
  cub: '<path d="M9 7L18 14H30L39 7L41 25Q39 41 24 42Q9 41 7 25Z" ' + S + '/><circle cx="17" cy="25" r="3.2" fill="currentColor"/><circle cx="31" cy="25" r="3.2" fill="currentColor"/><path d="M21 33H27L24 36Z" fill="currentColor" stroke="currentColor" stroke-width="2"/>',
  minion: '<path d="M8 9Q24 3 40 9V24Q39 39 24 45Q9 39 8 24Z" ' + S + '/><path fill-rule="evenodd" d="M24 6Q33 6 40 9V24Q39 39 24 45ZM28 22Q33 18 37 22Q33 25 28 22Z" fill="currentColor"/><path d="M12 22Q16 18 20 22" ' + S + '/>',
  jester: '<path d="M8 32L5 13L17 23L24 7L31 23L43 13L40 32Z" fill="currentColor"/><path d="M9 40H39" ' + S + '/><circle cx="5" cy="11" r="3" fill="currentColor"/><circle cx="24" cy="5" r="3" fill="currentColor"/><circle cx="43" cy="11" r="3" fill="currentColor"/>',
  book: '<path d="M24 12Q16 6 5 9V39Q16 36 24 42Q32 36 43 39V9Q32 6 24 12V42" ' + S + '/>',
  menu: '<path d="M8 13H40M8 24H40M8 35H40" ' + S + '/>',
  close: '<path d="M11 11L37 37M37 11L11 37" ' + S + '/>',
  moon: '<path d="M33 7A19 19 0 1 0 41 33A16 16 0 0 1 33 7Z" fill="currentColor"/>'
};
export const ico = (name) => '<svg class="ico" viewBox="0 0 48 48" aria-hidden="true">' + (ICO[name] || '') + '</svg>';

/* Hàng mái nhà dưới bầu trời */
export const ROOF = '<svg class="roof" viewBox="0 0 800 72" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><path fill="currentColor" d="M0 72V48L22 44L40 30Q62 25 84 30L104 44L128 48V56H160V40L150 38L196 14L242 38L232 40V56H276Q280 34 270 12Q284 22 286 34Q294 18 310 14Q296 28 290 56H338V46L326 44Q352 24 378 22Q404 24 430 44L418 46V56H470V34L458 32L510 6L562 32L550 34V56H596V46L620 26L644 46V56H676Q682 30 668 6Q684 16 688 32Q698 14 716 12Q698 26 692 56H728V44L716 42L760 20L800 38V72Z"/></svg>';
