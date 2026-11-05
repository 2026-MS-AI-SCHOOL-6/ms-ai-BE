import { uploadImageToBlob } from '../services/azureBlobService.js';

export async function handleImageUpload(req, res) {
  try {
    if (!req.file) {
      return res.status(400).json({ error: '업로드할 이미지가 없습니다.' });
    }

    // 1. Azure Blob Storage에 업로드 수행
    const imageUrl = await uploadImageToBlob(req.file);

    // 2. (선택) 여기서 받아온 imageUrl을 Cosmos DB의 UserImage 컨테이너에 기록할 수도 있습니다!

    return res.status(200).json({
      success: true,
      message: '이미지 업로드 성공',
      url: imageUrl, // 프론트엔드나 다음 단계(Face API)에서 쓸 수 있는 URL
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
}