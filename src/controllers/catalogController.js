import { getAllHairStyles, getAllHairColors } from '../services/catalogService.js';
import { fetchTrendTop10 } from '../services/trendService.js';

// 헤어스타일 목록 가져오기 API 핸들러
export async function getHairStyles(req, res) {
  try {
    const { category, search } = req.query;
    const styles = await getAllHairStyles(category, search);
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

// 트렌드 TOP 10 조회 API 핸들러
export const getTrendTop10 = async (req, res) => {
    try {
        const top10Styles = await fetchTrendTop10();

        return res.status(200).json({
            success: true,
            count: top10Styles.length,
            data: top10Styles
        });

    } catch (error) {
        console.error("트렌드 TOP 10 컨트롤러 오류:", error.message);
        return res.status(500).json({
            success: false,
            message: "트렌드 데이터를 불러오는 중 오류가 발생했습니다."
        });
    }
};