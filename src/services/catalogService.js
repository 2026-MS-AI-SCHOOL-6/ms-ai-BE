import { hairStyleContainer, hairColorContainer } from '../config/cosmosClient.js';

// 1. 모든 헤어스타일 목록 조회
export async function getAllHairStyles() {
  try {
    const querySpec = { query: "SELECT * FROM c" };
    const { resources } = await hairStyleContainer.items.query(querySpec).fetchAll();
    return resources;
  } catch (error) {
    throw new Error(`헤어스타일 목록 조회 실패: ${error.message}`);
  }
}

// 2. 모든 헤어컬러 목록 조회
export async function getAllHairColors() {
  try {
    const querySpec = { query: "SELECT * FROM c" };
    const { resources } = await hairColorContainer.items.query(querySpec).fetchAll();
    return resources;
  } catch (error) {
    throw new Error(`헤어컬러 목록 조회 실패: ${error.message}`);
  }
}