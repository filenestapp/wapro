import {routing} from '@/i18n/routing';
import Page, {generateMetadata as pageMetadata} from '../../[locale]/page-not-found/page';

const params = Promise.resolve({locale: routing.defaultLocale});

export const dynamic = 'force-static';

export function generateMetadata() {
  return pageMetadata({params});
}

export default function EnglishPage() {
  return <Page params={params} />;
}
