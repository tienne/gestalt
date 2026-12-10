import { Schema, model } from 'mongoose';

const addressSchema = new Schema(
  { city: String, zip: { type: String, required: true } },
  { _id: false },
);

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true },
    name: String,
    address: addressSchema,
    profile: { bio: String, age: { type: Number, default: 0 } },
    roles: [String],
  },
  { timestamps: true },
);

userSchema.index({ name: 1, email: 1 }, { name: 'name_email' });

export const User = model('User', userSchema);
