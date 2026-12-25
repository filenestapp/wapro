import {routing} from '@/i18n/routing';
import Page from '../[locale]/page';

const params = Promise.resolve({locale: routing.defaultLocale});

export const dynamic = 'force-static';

export default function EnglishPage() {
  return <Page params={params} />;
}
