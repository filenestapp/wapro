// Simple script to create basic icons
// This creates a green circle with WA+ text for the Chrome extension

const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d');

function createIcon(size, filename) {
  canvas.width = size;
  canvas.height = size;
  
  // Clear canvas
  ctx.clearRect(0, 0, size, size);
  
  // Draw green circle
  ctx.fillStyle = '#00D85C';
  ctx.beginPath();
  ctx.arc(size/2, size/2, size/2 - 2, 0, 2 * Math.PI);
  ctx.fill();
  
  // Draw WA+ text
  ctx.fillStyle = 'white';
  ctx.font = `bold ${Math.floor(size/4)}px Arial`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('WA+', size/2, size/2);
  
  // Convert to blob and download
  canvas.toBlob(blob => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  });
}

// Usage: Run in browser console to generate icons
// createIcon(16, 'icon16.png');
// createIcon(48, 'icon48.png');
// createIcon(128, 'icon128.png');