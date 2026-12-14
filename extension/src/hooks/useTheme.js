import React, { createContext, useContext, useState, useEffect } from 'react';
import { debugLogger } from '../utils/debug';
import { settingService } from '../services/settingService';
import { getCurrentDatabase } from '../utils/database';

const ThemeContext = createContext();

export const ThemeProvider = ({ children }) => {
  const [theme, setTheme] = useState('light');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Load saved theme from database
    const loadTheme = async () => {
      try {
        // Check if database is ready
        getCurrentDatabase();

        const savedTheme = await settingService.getSetting('theme', 'light');
        applyTheme(savedTheme);
        setTheme(savedTheme);
      } catch (error) {
        // If database not ready, just use default and don't log error
        if (!error?.message?.includes('not initialized')) {
          debugLogger.error('Failed to load theme setting:', error);
        }
        applyTheme('light');
        setTheme('light');
      } finally {
        setLoading(false);
      }
    };

    loadTheme();
  }, []);

  const applyTheme = (newTheme) => {
    const root = document.documentElement;
    
    if (newTheme === 'system') {
      // Use system preference
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      if (prefersDark) {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
    } else if (newTheme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  };

  const changeTheme = async (newTheme) => {
    try {
      await settingService.setSetting('theme', newTheme);
      setTheme(newTheme);
      applyTheme(newTheme);
    } catch (error) {
      debugLogger.error('Failed to save theme setting:', error);
    }
  };

  // Listen for system theme changes when theme is set to 'system'
  useEffect(() => {
    if (theme === 'system') {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handleChange = () => applyTheme('system');
      
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }
  }, [theme]);

  const value = {
    theme,
    changeTheme,
    loading,
    isDark: theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  };

  return React.createElement(
    ThemeContext.Provider,
    { value: value },
    children
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};