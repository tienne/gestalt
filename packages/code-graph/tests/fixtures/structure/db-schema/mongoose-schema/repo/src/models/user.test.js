import { Schema, model } from 'mongoose';

export const Ghost = model('Ghost', new Schema({ name: String }));
