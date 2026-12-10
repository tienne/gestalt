import mongoose from 'mongoose';

const postSchema = new mongoose.Schema(
  {
    title: { type: String, required: [true, 'title is required'] },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    tags: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Tag' }],
    meta: new mongoose.Schema({ views: Number }),
  },
  { versionKey: false, timestamps: { createdAt: 'created', updatedAt: false } },
);

export const Post = mongoose.model('Post', postSchema);
export const Tag = mongoose.model('Tag', new mongoose.Schema({ label: String }), 'tag_list');
export const Category = mongoose.model('Category', new mongoose.Schema({ title: String }));
export const Inbox = mongoose.model(
  'Inbox',
  new mongoose.Schema({ owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User' } }),
);
