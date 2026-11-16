// "현재 스타일 유지" 조합 (DB 의 HairStyle / HairLength / HairCurl id 와 같아야 한다)
//   - 염색: FE 는 사진 + colorId 만 보내고, 서버가 이 조합을 채운다
//   - 레퍼런스 합성: FE 는 사진 2장 + colorId 만 보내고, 서버가 이 조합을 채운다
export const KEEP_STYLE = Object.freeze({
  styleId: 'style_00',
  lengthId: 'KEEP_CURRENT',
  curlId: 'STRAIGHT',
});
