'use client';

import Image from 'next/image';
import { useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, X } from 'lucide-react';

interface Screenshot {
  src: string;
  alt: string;
  title: string;
  description: string;
}

interface ScreenshotGalleryProps {
  screenshots: Screenshot[];
  className?: string;
}

export function ScreenshotGallery({ screenshots, className = '' }: ScreenshotGalleryProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);

  const nextImage = () => {
    setCurrentIndex((prev) => (prev + 1) % screenshots.length);
  };

  const prevImage = () => {
    setCurrentIndex((prev) => (prev - 1 + screenshots.length) % screenshots.length);
  };

  const openLightbox = (index: number) => {
    setCurrentIndex(index);
    setIsLightboxOpen(true);
  };

  const closeLightbox = () => {
    setIsLightboxOpen(false);
  };

  return (
    <div className={`screenshot-gallery ${className}`}>
      {/* Main Image Display */}
      <div className="relative">
        <div
          className="relative aspect-video rounded-xl overflow-hidden cursor-pointer shadow-2xl ring-1 ring-gray-900/10 hover:ring-brand-primary/50 transition-all"
          onClick={() => openLightbox(currentIndex)}
        >
          <Image
            src={screenshots[currentIndex].src}
            alt={screenshots[currentIndex].alt}
            fill
            className="object-cover"
            priority
          />
          <div className="absolute inset-0 bg-black/0 hover:bg-black/10 transition-colors flex items-center justify-center opacity-0 hover:opacity-100">
            <Maximize2 className="h-12 w-12 text-white drop-shadow-lg" />
          </div>
        </div>

        {/* Navigation Arrows */}
        {screenshots.length > 1 && (
          <>
            <button
              onClick={prevImage}
              className="absolute left-4 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white p-2 rounded-full shadow-lg transition-all hover:scale-110"
              aria-label="Previous screenshot"
            >
              <ChevronLeft className="h-5 w-5 text-gray-900" />
            </button>
            <button
              onClick={nextImage}
              className="absolute right-4 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white p-2 rounded-full shadow-lg transition-all hover:scale-110"
              aria-label="Next screenshot"
            >
              <ChevronRight className="h-5 w-5 text-gray-900" />
            </button>
          </>
        )}
      </div>

      {/* Title and Description */}
      <div className="mt-4 text-center">
        <h3 className="text-lg font-semibold text-gray-900">
          {screenshots[currentIndex].title}
        </h3>
        <p className="text-sm text-gray-600 mt-1">
          {screenshots[currentIndex].description}
        </p>
      </div>

      {/* Thumbnail Strip */}
      {screenshots.length > 1 && (
        <div className="mt-6 flex gap-3 justify-center overflow-x-auto pb-2">
          {screenshots.map((screenshot, index) => (
            <button
              key={index}
              onClick={() => setCurrentIndex(index)}
              className={`relative flex-shrink-0 w-20 h-14 rounded-lg overflow-hidden ring-2 transition-all ${
                index === currentIndex
                  ? 'ring-brand-primary scale-105'
                  : 'ring-gray-200 hover:ring-gray-300'
              }`}
              aria-label={`View ${screenshot.title}`}
            >
              <Image
                src={screenshot.src}
                alt={screenshot.alt}
                fill
                className="object-cover"
              />
            </button>
          ))}
        </div>
      )}

      {/* Lightbox */}
      {isLightboxOpen && (
        <div
          className="fixed inset-0 bg-black/90 z-50 flex items-center justify-center p-4"
          onClick={closeLightbox}
        >
          <button
            onClick={closeLightbox}
            className="absolute top-4 right-4 text-white hover:text-gray-200 transition-colors"
            aria-label="Close lightbox"
          >
            <X className="h-8 w-8" />
          </button>

          <div
            className="relative max-w-7xl w-full aspect-video"
            onClick={(e) => e.stopPropagation()}
          >
            <Image
              src={screenshots[currentIndex].src}
              alt={screenshots[currentIndex].alt}
              fill
              className="object-contain rounded-lg"
              priority
            />
          </div>

          {screenshots.length > 1 && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  prevImage();
                }}
                className="absolute left-4 top-1/2 -translate-y-1/2 bg-white/10 hover:bg-white/20 p-3 rounded-full transition-all"
                aria-label="Previous screenshot"
              >
                <ChevronLeft className="h-8 w-8 text-white" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  nextImage();
                }}
                className="absolute right-4 top-1/2 -translate-y-1/2 bg-white/10 hover:bg-white/20 p-3 rounded-full transition-all"
                aria-label="Next screenshot"
              >
                <ChevronRight className="h-8 w-8 text-white" />
              </button>
            </>
          )}

          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 text-white text-sm bg-black/50 px-4 py-2 rounded-full">
            {currentIndex + 1} / {screenshots.length}
          </div>
        </div>
      )}
    </div>
  );
}
