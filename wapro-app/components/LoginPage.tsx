'use client';

import { useState, useRef, useEffect } from 'react';
import { apiClient, ApiError } from '@/lib/api';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/components/I18nProvider';
import LanguageSwitcher from '@/components/LanguageSwitcher';
import { MessageSquare, Loader2, ArrowLeft, RotateCw } from 'lucide-react';
import PhoneInput from 'react-phone-input-2';
import 'react-phone-input-2/lib/style.css';

const OTP_RESEND_COOLDOWN_SECONDS = 60;

export default function LoginPage() {
  const { t } = useI18n();
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [error, setError] = useState('');
  const router = useRouter();
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (apiClient.isAuthenticated()) {
      router.replace('/chats');
    }
  }, [router]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const sendOtpRequest = async (isResend = false) => {
    if (!phone) return;
    if (isResend) {
      setResending(true);
    } else {
      setLoading(true);
    }
    setError('');

    try {
      const response = await apiClient.sendOtp(phone);
      if (response.code === 0) {
        setStep('otp');
        setResendCooldown(OTP_RESEND_COOLDOWN_SECONDS);
        setTimeout(() => inputRefs.current[0]?.focus(), 100);
      } else {
        setError(response.message || t('login.sendOtpFailed'));
      }
    } catch (err) {
      if (err instanceof ApiError && err.message) {
        setError(err.message);
      } else {
        setError(t('login.networkError'));
      }
    } finally {
      setLoading(false);
      setResending(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendOtpRequest(false);
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || resending || loading) return;
    setOtp(['', '', '', '', '', '']);
    await sendOtpRequest(true);
  };

  const handleOtpChange = (index: number, value: string) => {
    if (value.length > 1) value = value[0];
    if (!/^\d*$/.test(value)) return;
    const newOtp = [...otp];
    newOtp[index] = value;
    setOtp(newOtp);
    if (value && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const pastedData = e.clipboardData.getData('text').trim().slice(0, 6);
    if (!pastedData) return;
    const newOtp = [...otp];
    pastedData.split('').forEach((char, i) => {
      if (i < 6 && /^\d$/.test(char)) newOtp[i] = char;
    });
    setOtp(newOtp);
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const otpValue = otp.join('');
      const response = await apiClient.verifyOtp(phone, otpValue);
      if (response.code === 0 && response.data?.token) {
        apiClient.setToken(response.data.token);
        router.push('/chats');
      } else {
        setError(response.message || t('login.invalidOtp'));
      }
    } catch (err) {
      if (err instanceof ApiError && err.message) {
        setError(err.message);
      } else {
        setError(t('login.networkError'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-b from-[#F3F0FF] via-[#FAF9FF] to-[#FAF9FF] text-[#16132B]">
      {/* Top Bar */}
      <header className="w-full max-w-5xl mx-auto px-4 sm:px-6 pt-4 flex items-center justify-end">
        <LanguageSwitcher />
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-4 py-8 sm:py-12">
        {/* Brand Emblem */}
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="w-14 h-14 rounded-2xl bg-[#5B3BEA] text-white shadow-md shadow-[#5B3BEA]/25 flex items-center justify-center mb-4">
            <MessageSquare className="w-7 h-7" strokeWidth={2.2} />
          </div>
          <h1 className="text-[#16132B] text-2xl sm:text-3xl font-bold tracking-tight mb-1">
            {t('app.title')}
          </h1>
          <p className="text-[#46435C] text-sm">
            {t('app.subtitle')}
          </p>
        </div>

        {/* Floating Card */}
        <div className="w-full max-w-md">
          <div className="bg-white rounded-2xl shadow-lg border border-[#E8E6F2] p-6 sm:p-8">
            {step === 'phone' ? (
              <>
                <h2 className="text-xl font-semibold text-[#16132B] mb-1.5">
                  {t('login.welcome')}
                </h2>
                <p className="text-[#46435C] text-sm mb-6">
                  {t('login.subtitle')}
                </p>

                <form onSubmit={handleSendOtp} className="space-y-4">
                  <div>
                    <label htmlFor="phone" className="block text-sm font-medium text-[#16132B] mb-2">
                      {t('login.phoneLabel')}
                    </label>
                    <PhoneInput
                      value={phone}
                      onChange={(value) => setPhone(value || '')}
                      country="sg"
                      preferredCountries={['sg', 'cn', 'my', 'us', 'gb']}
                      inputProps={{
                        id: 'phone',
                        name: 'phone',
                        required: true,
                        autoFocus: true,
                        placeholder: t('login.phonePlaceholder'),
                      }}
                      enableSearch
                      searchPlaceholder={t('chats.searchCountry')}
                      searchNotFound={t('country.notFound')}
                      disabled={loading}
                      containerStyle={{ width: '100%' }}
                      inputStyle={{
                        width: '100%',
                        height: '42px',
                        fontSize: '15px',
                        color: '#16132B',
                        border: '1px solid #E8E6F2',
                        borderRadius: '0.5rem',
                        paddingLeft: '48px',
                      }}
                      buttonStyle={{
                        border: '1px solid #E8E6F2',
                        borderTopLeftRadius: '0.5rem',
                        borderBottomLeftRadius: '0.5rem',
                        backgroundColor: '#F5F3FC',
                      }}
                      dropdownStyle={{ width: '300px', maxHeight: '200px', overflow: 'auto' }}
                      searchStyle={{ width: '100%', fontSize: '14px' }}
                    />
                  </div>

                  {error && (
                    <p className="text-[#B42318] text-sm bg-[#FEE2E2] border border-[#FECACA] p-3 rounded-lg" role="alert">
                      {error}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={loading || !phone}
                    className="w-full h-10 bg-[#5B3BEA] hover:bg-[#4A2BC9] active:bg-[#3C20B0] text-white font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] focus-visible:ring-offset-2"
                  >
                    {loading ? (
                      <span className="flex items-center justify-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {t('login.sending')}
                      </span>
                    ) : (
                      t('login.continue')
                    )}
                  </button>
                </form>
              </>
            ) : (
              <>
                <h2 className="text-xl font-semibold text-[#16132B] mb-1.5">
                  {t('login.otpSubtitle')}
                </h2>
                <p className="text-[#46435C] text-sm mb-6">
                  {t('login.otpSentTo')}{' '}
                  <span className="font-semibold text-[#16132B] tabular-nums">+{phone.replace(/^\+/, '')}</span>
                </p>

                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-[#16132B] mb-2">
                      {t('login.otpLabel')}
                    </label>
                    <div className="flex justify-between sm:justify-center gap-1.5 sm:gap-2">
                      {otp.map((digit, index) => (
                        <input
                          key={index}
                          ref={(el) => {
                            inputRefs.current[index] = el;
                          }}
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={1}
                          value={digit}
                          onChange={(e) => handleOtpChange(index, e.target.value)}
                          onKeyDown={(e) => handleOtpKeyDown(index, e)}
                          onPaste={handleOtpPaste}
                          className="w-10 h-11 sm:w-12 sm:h-12 text-center text-lg sm:text-xl font-semibold text-[#16132B] bg-[#FAF9FF] border border-[#E8E6F2] rounded-lg tabular-nums focus:outline-none focus:bg-white focus-visible:ring-2 focus-visible:ring-[#5B3BEA] focus:border-[#5B3BEA] transition-colors"
                          aria-label={`OTP digit ${index + 1}`}
                        />
                      ))}
                    </div>
                  </div>

                  {error && (
                    <p className="text-[#B42318] text-sm bg-[#FEE2E2] border border-[#FECACA] p-3 rounded-lg text-center" role="alert">
                      {error}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={loading || otp.join('').length !== 6}
                    className="w-full h-10 bg-[#5B3BEA] hover:bg-[#4A2BC9] active:bg-[#3C20B0] text-white font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] focus-visible:ring-offset-2"
                  >
                    {loading ? (
                      <span className="flex items-center justify-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {t('login.verifying')}
                      </span>
                    ) : (
                      t('login.verify')
                    )}
                  </button>

                  <div className="flex items-center justify-between pt-1 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setStep('phone');
                        setOtp(['', '', '', '', '', '']);
                        setError('');
                      }}
                      className="inline-flex items-center gap-1.5 text-[#46435C] py-1.5 px-2 text-sm hover:text-[#16132B] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] rounded-lg"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      {t('login.wrongNumber')}
                    </button>

                    <button
                      type="button"
                      onClick={handleResendOtp}
                      disabled={resendCooldown > 0 || resending || loading}
                      className="inline-flex items-center gap-1.5 py-1.5 px-2 text-sm font-medium text-[#5B3BEA] hover:text-[#4A2BC9] disabled:text-[#6B6882] disabled:cursor-not-allowed transition-colors tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5B3BEA] rounded-lg"
                    >
                      <RotateCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} />
                      {resendCooldown > 0
                        ? t('login.resendIn', { seconds: resendCooldown })
                        : t('login.resendCode')}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      </main>

      <footer className="py-6 text-center px-6">
        <p className="text-[#6B6882] text-xs sm:text-sm">
          {t('login.termsPrefix')}{' '}
          <a
            href="https://wapro.ai/terms"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#5B3BEA] hover:text-[#4A2BC9] underline underline-offset-2 font-medium"
          >
            {t('login.termsLink')}
          </a>{' '}
          {t('login.termsAnd')}{' '}
          <a
            href="https://wapro.ai/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#5B3BEA] hover:text-[#4A2BC9] underline underline-offset-2 font-medium"
          >
            {t('login.privacyLink')}
          </a>
        </p>
      </footer>
    </div>
  );
}
