import { resolve } from 'node:path';
import { migrate } from './migrate';

const ownerUrl = process.env.DATABASE_OWNER_URL;
if (!ownerUrl) {
  console.error('DATABASE_OWNER_URL is required to run migrations');
  process.exit(1);
}
const dir = resolve(__dirname, '../../../../db/migrations');
migrate(ownerUrl, dir)
  .then((applied) => console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database up to date'))
  .catch((error: Error) => {
    console.error(error.message);
    process.exit(1);
  });
