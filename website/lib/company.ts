import config from '@/config/company.json';
import {normalizeCompany} from './company-fields.mjs';

export type Company = {
  legalName: string;
  address: string;
  supportEmail: string;
};

export const company: Company = normalizeCompany(config);
