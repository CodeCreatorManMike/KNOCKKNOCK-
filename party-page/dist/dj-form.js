const djForm = document.querySelector('form[action="/api/djs"]');
const platforms = ['instagram', 'tiktok', 'snapchat'];

function validateAccounts() {
  const hasProfile = platforms.some(platform => djForm.elements[platform].value.trim());
  for (const platform of platforms) {
    const profile = djForm.elements[platform];
    const followers = djForm.elements[platform + '_followers'];
    followers.required = Boolean(profile.value.trim());
    profile.setCustomValidity(followers.value && !profile.value.trim()
      ? 'Enter the profile for this follower count.'
      : !hasProfile && platform === platforms[0] ? 'Add an Instagram, TikTok or Snapchat account.' : '');
  }
}

djForm.addEventListener('input', validateAccounts);
djForm.addEventListener('reset', () => queueMicrotask(validateAccounts));
validateAccounts();
