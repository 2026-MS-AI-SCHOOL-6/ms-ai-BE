import { getAllHairStyles, getAllHairColors } from '../services/catalogService.js';

// 헤어스타일 목록 가져오기 API 핸들러
export async function getHairStyles(req, res) {
  try {
    const styles = await getAllHairStyles();
    return res.status(200).json({
      success: true,
      data: styles
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
}

// 헤어컬러 목록 가져오기 API 핸들러
export async function getHairColors(req, res) {
  try {
    const colors = await getAllHairColors();
    return res.status(200).json({
      success: true,
      data: colors
    });
  } catch (error) {
    return res.status(500).json({ success: false, error: error.message });
  }
}