import {useTranslations} from 'next-intl';
import {company} from '@/lib/company';

export default function CompanyDetails({className}: {className: string}) {
  const t = useTranslations('footer');
  const {legalName, address, supportEmail} = company;
  if (!legalName && !address && !supportEmail) return null;

  return (
    <dl className={`text-ink-soft [overflow-wrap:anywhere] ${className}`}>
      {legalName && (
        <div>
          <dt className="inline font-semibold">{t('company')}</dt>{' '}
          <dd className="inline">{legalName}</dd>
        </div>
      )}
      {address && (
        <div>
          <dt className="inline font-semibold">{t('address')}</dt>{' '}
          <dd className="inline">{address}</dd>
        </div>
      )}
      {supportEmail && (
        <div>
          <dt className="inline font-semibold">{t('supportEmail')}</dt>{' '}
          <dd className="inline">
            <a href={`mailto:${supportEmail}`} className="text-grape-700 underline underline-offset-4">
              {supportEmail}
            </a>
          </dd>
        </div>
      )}
    </dl>
  );
}
