import React, { useState, useEffect } from 'react';

const LoadingScreen = ({ 
  total = 100, 
  processPerSecond = 10,
  message = "Loading WA Pro..."
}) => {
  const [processed, setProcessed] = useState(0);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!total || total <= 0) return;

    const interval = setInterval(() => {
      setProcessed(prev => {
        const maxProcessed = total - 1; // Maximum is total - 1
        const next = Math.min(prev + 1, maxProcessed);
        
        // Calculate progress percentage (max 99%)
        const progressPercent = Math.min((next / total) * 100, 99);
        setProgress(progressPercent);
        
        // Stop when we reach maximum
        if (next >= maxProcessed) {
          clearInterval(interval);
        }
        
        return next;
      });
    }, 1000 / processPerSecond); // Process rate per second

    return () => clearInterval(interval);
  }, [total, processPerSecond]);

  return (
    <div className="w-full h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
      <div className="text-center max-w-md mx-auto px-4">
        <div className="w-16 h-16 bg-wa-green rounded-full flex items-center justify-center mx-auto mb-6">
          <span className="text-white text-xl font-bold">WA+</span>
        </div>
        
        {/* Progress Section */}
        {total && total > 0 ? (
          <div className="mb-6">
            {/* Progress Bar */}
            <div className="mb-4">
              <div className="flex justify-between items-center mb-2">
                <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  Processing
                </span>
                <span className="text-sm font-medium text-wa-green dark:text-green-400">
                  {Math.round(progress)}%
                </span>
              </div>
              
              <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-3 shadow-inner">
                <div 
                  className="bg-gradient-to-r from-wa-green via-green-500 to-green-600 h-3 rounded-full transition-all duration-300 ease-out shadow-sm"
                  style={{ width: `${progress}%` }}
                >
                  <div className="h-full rounded-full bg-gradient-to-r from-transparent via-white/20 to-transparent animate-pulse"></div>
                </div>
              </div>
            </div>
            
            {/* Processing Counter */}
            <div className="text-sm text-gray-600 dark:text-gray-400 mb-4">
              <span className="font-medium">{processed.toLocaleString()}</span> / <span className="font-medium">{total.toLocaleString()}</span> items processed
            </div>
            
            {/* Processing Rate */}
            <div className="text-xs text-gray-500 dark:text-gray-500">
              Processing at {processPerSecond} items/second
            </div>
          </div>
        ) : (
          // Default spinner when no progress tracking
          <div className="animate-spin w-8 h-8 border-2 border-wa-green border-t-transparent rounded-full mx-auto mb-6"></div>
        )}
        
        {/* Status Message */}
        <p className="text-gray-600 dark:text-gray-400 text-base font-medium">
          {message}
        </p>
      </div>
    </div>
  );
};

export default LoadingScreen;