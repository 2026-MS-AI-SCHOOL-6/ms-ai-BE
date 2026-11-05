import { CosmosClient } from "@azure/cosmos";
import dotenv from "dotenv";
dotenv.config();

const endpoint = process.env.COSMOS_ENDPOINT;
const key = process.env.COSMOS_KEY;

if (!endpoint || !key) {
    throw new Error("COSMOS_ENDPOINT 또는 COSMOS_KEY가 .env 파일에 설정되어 있지 않습니다.");
}

const client = new CosmosClient({ endpoint, key });
const databaseId = process.env.DATABASE_NAME || "miro-db";
const database = client.database(databaseId);


export const userContainer = database.container("Users"); 
export const userImageContainer = database.container("UserImage");
export const hairStyleContainer = database.container("HairStyle");
export const hairColorContainer = database.container("HairColor");
export const styleHistoryContainer = database.container("StyleHistory");
export const feedbackContainer = database.container("Feedback");

export { client, database };