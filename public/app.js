// ===== DOM HELPERS =====
const $ = (selector, el = document) => el.querySelector(selector);
const $$ = (selector, el = document) => [...el.querySelectorAll(selector)];
function escapeHtml(value) {
  const element = document.createElement('span');
  element.textContent = String(value ?? '');
  return element.innerHTML;
}
function safeMediaUrl(value) {
  const url = typeof value === 'string' ? value : '';
  if (/^\/uploads\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp|mp4|webm|ogg|mov)$/i.test(url) ||
      /^https:\/\/[^\s"'<>]+$/i.test(url)) {
    return escapeHtml(url);
  }
  return '';
}

// ===== FORMATTING =====
const money = (amount) => 'KES ' + Number(amount || 0).toLocaleString();

// ===== TOAST NOTIFICATIONS (Pop-ups) =====
const toast = (msg) => {
  let t = document.getElementById('toast');
  if (!t) { 
    t = document.createElement('div'); 
    t.id = 'toast'; 
    t.className = 'toast'; 
    document.body.appendChild(t); 
  }
  t.textContent = msg; 
  t.classList.add('show');
  
  clearTimeout(t._timer); 
  t._timer = setTimeout(() => t.classList.remove('show'), 3000);
};

// ===== API FETCH WRAPPER =====
// This handles all communication with the backend (server.js)
async function api(path, opts = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(opts.headers || {})
  };

  const config = {
    ...opts,
    headers
  };

  try {
    const res = await fetch(path, config);
    
    // If the server returns a 401 Unauthorized (e.g., expired token)
    if (res.status === 401) {
      localStorage.removeItem('insta_token');
      if (window.location.pathname !== '/admin.html') {
        window.location.href = '/admin.html'; // Force back to login
      }
      throw new Error('Session expired. Please log in again.');
    }

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'Request failed');
    }

    return data;
  } catch (err) {
    console.error(`API Error on ${path}:`, err.message);
    throw err;
  }
}

// ===== 5-SECOND BACKGROUND SLIDESHOW =====
// This runs automatically if it finds the .slide elements on the page
document.addEventListener('DOMContentLoaded', () => {
  const slides = document.querySelectorAll('.slide');
  
  if (slides.length > 0) {
    let currentSlide = 0;
    
    // Set the first slide to active immediately
    slides[0].classList.add('active');

    setInterval(() => {
      // Remove active class from current slide
      slides[currentSlide].classList.remove('active');
      
      // Move to next slide (loop back to 0 if at the end)
      currentSlide = (currentSlide + 1) % slides.length;
      
      // Add active class to new slide
      slides[currentSlide].classList.add('active');
    }, 5000); // 5000 milliseconds = 5 seconds
  }
});