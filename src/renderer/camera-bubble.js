'use strict';
// Live camera preview shown while recording. The real camera track is recorded by the toolbar.
(async () => {
  const init = await api.getInit();
  const wrap = document.getElementById('wrap'), v = document.getElementById('v'), msg = document.getElementById('msg');
  wrap.className = init.camShape || 'circle';
  if (init.camMirror !== false) v.classList.add('mirror');
  try {
    const id = init.cameraDeviceId;
    v.srcObject = await navigator.mediaDevices.getUserMedia({ video: { deviceId: id && id !== 'default' ? { exact: id } : undefined, width: { ideal: 640 }, height: { ideal: 360 } } });
    msg.remove();
  } catch (e) { msg.textContent = 'Camera unavailable'; }
})();
