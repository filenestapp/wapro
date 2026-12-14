'use client';

import { useState, useRef, useEffect } from 'react';
import { apiClient } from '@/lib/api';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/components/I18nProvider';
import PhoneInput from 'react-phone-input-2';
import 'react-phone-input-2/lib/style.css';

export default function LoginPage() {
  const { t } = useI18n();
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (apiClient.isAuthenticated()) {
      router.replace('/chats');
    }
  }, [router]);

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phone) return;
    setLoading(true);
    setError('');

    try {
      const response = await apiClient.sendOtp(phone);
      if (response.code === 0) {
        setStep('otp');
        setTimeout(() => inputRefs.current[0]?.focus(), 100);
      } else {
        setError(response.message || 'Failed to send OTP');
      }
    } catch {
      setError(t('login.networkError'));
    } finally {
      setLoading(false);
    }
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
    } catch {
      setError(t('login.networkError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="min-h-screen flex flex-col bg-whatsapp-green">
        <main className="flex-1 flex flex-col items-center justify-center px-4 py-12">
          <div className="mb-8">
            <svg className="w-24 h-24 text-white" viewBox="0 0 100 100" fill="currentColor" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <path d="M50 10C27.9 10 10 27.9 10 50c0 8.9 2.9 17.1 7.8 23.8L12.5 88l14.3-6.6C33.1 85.4 41.3 88 50 88c22.1 0 40-17.9 40-40S72.1 10 50 10z" opacity="0.3" />
              <path d="M68.1 31.7c-.7-.3-4.2-2-4.9-2.5-.7-.3-1.2-.1-1.6.4-.4.5-1.6 1.6-2.1 2-.5.4-.9.6-1.6.3-.7-.3-2.8-.9-4.3-1.8-1.6-1-2.8-.7-3.2-.6-.4 0-1 .3-1.5.8-.5.5-1.2 1.3-1.2 1.3s-1.9 3-2.4 3.6c-.5.6-.1 1.6.3 2.2.4.6.8 1.5 3.2 3.8 2.6 4.7 5.1 5.6 5.8 6 .7.4 1.2.2 1.7-.3.5-.5 1.9-1.6 2.4-2.1.5-.5.9-.3 1.6-.6z" fill="white" />
            </svg>
          </div>

          <h1 className="text-white text-3xl font-semibold mb-1" style={{ fontFamily: 'Poppins, sans-serif' }}>
            {t('app.title')}
          </h1>
          <p className="text-white/90 text-sm mb-12" style={{ fontFamily: 'Open Sans, sans-serif' }}>
            {t('app.subtitle')}
          </p>

          <div className="w-full max-w-md">
            <div className="bg-white rounded-t-3xl shadow-2xl p-8">
              {step === 'phone' ? (
                <>
                  <h2 className="text-xl font-semibold text-gray-800 mb-2" style={{ fontFamily: 'Poppins, sans-serif' }}>
                    {t('login.welcome')}
                  </h2>
                  <p className="text-gray-600 text-sm mb-6" style={{ fontFamily: 'Open Sans, sans-serif' }}>
                    {t('login.subtitle')}
                  </p>

                  <form onSubmit={handleSendOtp} className="space-y-4">
                    <div>
                      <label htmlFor="phone" className="block text-sm font-medium text-gray-700 mb-2">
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
                          height: '40px',
                          fontSize: '16px',
                          fontFamily: 'Open Sans, sans-serif',
                          border: '1px solid #d1d5db',
                          borderRadius: '0.5rem',
                          paddingLeft: '48px',
                        }}
                        buttonStyle={{
                          border: '1px solid #d1d5db',
                          borderTopLeftRadius: '0.5rem',
                          borderBottomLeftRadius: '0.5rem',
                          backgroundColor: '#f9fafb',
                        }}
                        dropdownStyle={{ width: '300px', maxHeight: '200px', overflow: 'auto' }}
                        searchStyle={{ width: '100%', fontSize: '14px', fontFamily: 'Open Sans, sans-serif' }}
                      />
                    </div>

                    {error && (
                      <p className="text-red-500 text-sm bg-red-50 p-3 rounded-lg" role="alert">
                        {error}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={loading || !phone}
                      className="w-full h-10 text-white font-medium rounded-lg transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-90 focus-visible:ring-2 focus-visible:ring-green-500 focus-visible:ring-offset-2"
                      style={{ backgroundColor: '#25D366', fontFamily: 'Poppins, sans-serif' }}
                    >
                      {loading ? (
                        <span className="flex items-center justify-center">
                          <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                          </svg>
                          {t('login.sending')}
                        </span>
                      ) : t('login.continue')}
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <h2 className="text-xl font-semibold text-gray-800 mb-2" style={{ fontFamily: 'Poppins, sans-serif' }}>
                    Verify your number
                  </h2>
                  <p className="text-gray-600 text-sm mb-6" style={{ fontFamily: 'Open Sans, sans-serif' }}>
                    Enter the 6-digit code sent to<br />
                    <span className="font-semibold">{phone}</span>
                  </p>

                  <form onSubmit={handleVerifyOtp} className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        {t('login.otpLabel')}
                      </label>
                      <div className="flex justify-center gap-2">
                        {otp.map((digit, index) => (
                          <input
                            key={index}
                            ref={(el) => { inputRefs.current[index] = el; }}
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={1}
                            value={digit}
                            onChange={(e) => handleOtpChange(index, e.target.value)}
                            onKeyDown={(e) => handleOtpKeyDown(index, e)}
                            onPaste={handleOtpPaste}
                            className="w-12 h-12 text-center text-xl font-semibold border border-gray-300 rounded-lg focus:outline-none focus-visible:ring-2 focus:ring-green-500 transition-colors duration-200"
                            style={{ fontFamily: 'Open Sans, sans-serif' }}
                            aria-label={`OTP digit ${index + 1}`}
                          />
                        ))}
                      </div>
                    </div>

                    {error && (
                      <p className="text-red-500 text-sm bg-red-50 p-3 rounded-lg text-center" role="alert">
                        {error}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={loading || otp.join('').length !== 6}
                      className="w-full h-10 text-white font-medium rounded-lg transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-90 focus-visible:ring-2 focus-visible:ring-green-500 focus-visible:ring-offset-2"
                      style={{ backgroundColor: '#25D366', fontFamily: 'Poppins, sans-serif' }}
                    >
                      {loading ? (
                        <span className="flex items-center justify-center">
                          <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                          </svg>
                          {t('login.verifying')}
                        </span>
                      ) : t('login.verify')}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setStep('phone');
                        setOtp(['', '', '', '', '', '']);
                        setError('');
                      }}
                      className="w-full text-gray-600 py-2 text-sm hover:text-gray-800 transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-green-500 focus-visible:ring-offset-2 rounded"
                      style={{ fontFamily: 'Open Sans, sans-serif' }}
                    >
                      {t('login.wrongNumber')}
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        </main>

        <footer className="py-6 text-center">
          <p className="text-white/80 text-sm px-6" style={{ fontFamily: 'Open Sans, sans-serif' }}>
            By continuing, you agree to our Terms of Service and Privacy Policy
          </p>
        </footer>
      </div>
    </>
  );
}
