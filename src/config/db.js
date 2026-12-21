import mongoose from 'mongoose';

const cache = global._caresyncMongo || (global._caresyncMongo = { conn: null, promise: null });

export async function connectDB() {
  if (cache.conn && mongoose.connection.readyState === 1) return cache.conn;
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set');
  if (!cache.promise) {
    cache.promise = mongoose
      .connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 })
      .then((conn) => { cache.conn = conn; return conn; })
      .catch((err) => { cache.promise = null; cache.conn = null; throw err; });
  }
  return cache.promise;
}
