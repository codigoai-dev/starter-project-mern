import { MongoClient, type Db, type Document } from 'mongodb';

// One shared client. Created on first use, so pages without data never need a database.
const shared = globalThis as unknown as { mongo?: MongoClient };

export function db(): Db {
  shared.mongo ??= new MongoClient(process.env.MONGODB_URL ?? 'mongodb://localhost:27017/app', {
    serverSelectionTimeoutMS: 5000,
  });
  return shared.mongo.db(); // the database named in the URL
}

// Never put a request object into a filter: { email: req.body.email } lets a caller send operators.
// Check types first: if (typeof req.body.email !== 'string') ...
export const collection = <T extends Document = Document>(name: string) => db().collection<T>(name);
