// Image compression utilities for WhatsApp media handling
import { debugLogger } from './debug';

export interface ImageCompressionConfig {
  enabled: boolean;
  maxWidth: number;
  maxHeight: number;
  quality: number; // 0.1 to 1.0
  maxSizeKB: number; // Maximum file size in KB
}

export const IMAGE_COMPRESSION_CONFIG: ImageCompressionConfig = {
  enabled: true,
  maxWidth: 1280,
  maxHeight: 1280,
  quality: 0.8,
  maxSizeKB: 500 // 500KB max
};

/**
 * Compress an image blob to reduce file size
 * @param blob - The original image blob
 * @param config - Compression configuration (optional)
 * @returns Promise<Blob> - The compressed image blob
 */
export async function compressImage(
  blob: Blob, 
  config: Partial<ImageCompressionConfig> = {}
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      // Merge with default config
      const finalConfig = { ...IMAGE_COMPRESSION_CONFIG, ...config };
      
      // Check if compression is enabled
      if (!finalConfig.enabled) {
        resolve(blob);
        return;
      }

      // Check if it's actually an image
      if (!blob.type.startsWith('image/')) {
        resolve(blob);
        return;
      }

      // Check if file is already small enough
      const sizeKB = blob.size / 1024;
      if (sizeKB <= finalConfig.maxSizeKB) {
        debugLogger.log(`Image already small enough: ${sizeKB.toFixed(1)}KB <= ${finalConfig.maxSizeKB}KB`);
        resolve(blob);
        return;
      }

      debugLogger.log(`Compressing image: ${sizeKB.toFixed(1)}KB -> target: ${finalConfig.maxSizeKB}KB`);

      // Create canvas for compression
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not get canvas context'));
        return;
      }

      // Create image element
      const img = new Image();
      
      img.onload = () => {
        try {
          // Calculate new dimensions while maintaining aspect ratio
          let { width, height } = img;
          const aspectRatio = width / height;

          if (width > finalConfig.maxWidth) {
            width = finalConfig.maxWidth;
            height = width / aspectRatio;
          }

          if (height > finalConfig.maxHeight) {
            height = finalConfig.maxHeight;
            width = height * aspectRatio;
          }

          // Set canvas dimensions
          canvas.width = width;
          canvas.height = height;

          // Draw and compress
          ctx.drawImage(img, 0, 0, width, height);

          // Convert to blob with compression
          canvas.toBlob(
            (compressedBlob) => {
              if (compressedBlob) {
                const compressedSizeKB = compressedBlob.size / 1024;
                debugLogger.log(`Image compressed: ${sizeKB.toFixed(1)}KB -> ${compressedSizeKB.toFixed(1)}KB (${((1 - compressedBlob.size / blob.size) * 100).toFixed(1)}% reduction)`);
                resolve(compressedBlob);
              } else {
                reject(new Error('Failed to compress image'));
              }
            },
            blob.type,
            finalConfig.quality
          );
        } catch (error) {
          reject(error);
        }
      };

      img.onerror = () => {
        reject(new Error('Failed to load image for compression'));
      };

      // Load the image
      img.src = URL.createObjectURL(blob);
    } catch (error) {
      reject(error);
    }
  });
}

/**
 * Convert blob to base64 with optional compression
 * @param blob - The blob to convert
 * @param compress - Whether to compress if it's an image
 * @param config - Compression configuration
 * @returns Promise<string> - Base64 string
 */
export async function blobToBase64WithCompression(
  blob: Blob,
  compress: boolean = true,
  config?: Partial<ImageCompressionConfig>
): Promise<string> {
  try {
    // Compress if it's an image and compression is enabled
    let finalBlob = blob;
    if (compress && blob.type.startsWith('image/')) {
      finalBlob = await compressImage(blob, config);
    }

    // Convert to base64
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('Failed to convert blob to base64'));
        }
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(finalBlob);
    });
  } catch (error) {
    throw new Error(`Failed to process blob: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Get optimized compression config based on file size
 * @param originalSizeKB - Original file size in KB
 * @returns ImageCompressionConfig
 */
export function getOptimizedCompressionConfig(originalSizeKB: number): Partial<ImageCompressionConfig> {
  if (originalSizeKB <= 100) {
    // Small files - minimal compression
    return {
      quality: 0.9,
      maxWidth: 1920,
      maxHeight: 1920
    };
  } else if (originalSizeKB <= 500) {
    // Medium files - standard compression
    return IMAGE_COMPRESSION_CONFIG;
  } else if (originalSizeKB <= 2000) {
    // Large files - more aggressive compression
    return {
      quality: 0.7,
      maxWidth: 1024,
      maxHeight: 1024
    };
  } else {
    // Very large files - maximum compression
    return {
      quality: 0.6,
      maxWidth: 800,
      maxHeight: 800
    };
  }
}