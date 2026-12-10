import { Schema } from 'mongoose';

// model로 등록하지 않은 스키마는 컬렉션이 아니다
export const draftSchema = new Schema({ body: String });
