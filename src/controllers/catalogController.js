import { getAllHairStyles, getAllHairColors, getAllHairLengths, getStyleOptions } from '../services/catalogService.js';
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
    console.error('헤어스타일 목록 조회 오류:', error.message);
    return res.status(500).json({ success: false, error: '헤어스타일 목록을 불러오지 못했습니다.' });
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
    console.error('헤어컬러 목록 조회 오류:', error.message);
    return res.status(500).json({ success: false, error: '헤어컬러 목록을 불러오지 못했습니다.' });
  }
}

// 기장 목록 가져오기 API 핸들러
export async function getHairLengths(req, res) {
  try {
    const lengths = await getAllHairLengths();
    return res.status(200).json({ success: true, data: lengths });
  } catch (error) {
    console.error('기장 목록 조회 오류:', error.message);
    return res.status(500).json({ success: false, error: '기장 목록을 불러오지 못했습니다.' });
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

// 이미 고른 스타일 + 기장에서 고를 수 있는 컬 목록 API 핸들러
export async function getHairStyleOptions(req, res) {
  try {
    const lengthId = String(req.query.lengthId ?? '').trim();
    if (!lengthId) {
      return res.status(400).json({ success: false, error: 'lengthId 가 필요합니다.' });
    }
    const options = await getStyleOptions(req.params.id, lengthId);
    if (!options) {
      return res.status(404).json({ success: false, error: '헤어스타일을 찾을 수 없습니다.' });
    }
    return res.status(200).json({ success: true, data: options });
  } catch (error) {
    console.error('스타일 옵션 조회 오류:', error.message);
    return res.status(500).json({ success: false, error: '스타일 옵션을 불러오지 못했습니다.' });
  }
}
