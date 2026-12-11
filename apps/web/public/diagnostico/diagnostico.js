// Diagnóstico de conectividad desde Cuba (F0-05). JavaScript sin dependencias, ~5 KB.
// Cada prueba mide el tiempo hasta la respuesta. Las que no permiten leer la respuesta desde otro
// origen (modo «opaco») solo dicen si el servidor contestó: un bloqueo por país suele verse como
// error de red o rechazo; una respuesta opaca no descarta un 403. El informe lo explica.
'use strict';
(function () {
  var LIMITE_MS = 20000;
  // Lista editable: para probar otro proveedor, añádalo aquí y en la CSP del Caddyfile.
  var PRUEBAS = [
    { id: 'api', nombre: 'API de enfermera24', url: '/api/v1/salud', modo: 'cors' },
    {
      id: 'descarga',
      nombre: 'Descarga de 64 KB (velocidad)',
      url: '/diagnostico/muestra-64k.bin',
      modo: 'cors',
      bytes: 65536,
    },
    {
      id: 'github_raw',
      nombre: 'GitHub (paquetes de la app)',
      url: 'https://raw.githubusercontent.com/maxmenendez-arch/kotaru/enfermera24-paquetes/version.txt',
      modo: 'cors',
    },
    { id: 'tropipay_sandbox', nombre: 'TropiPay (pruebas)', url: 'https://tropipay-dev.herokuapp.com/', modo: 'opaco' },
    { id: 'tropipay', nombre: 'TropiPay', url: 'https://www.tropipay.com/', modo: 'opaco' },
    { id: 'osm', nombre: 'Mapas (OpenStreetMap)', url: 'https://tile.openstreetmap.org/0/0/0.png', modo: 'imagen' },
    { id: 'fcm', nombre: 'Avisos push (Firebase)', url: 'https://fcm.googleapis.com/', modo: 'opaco' },
    { id: 'expo_push', nombre: 'Avisos push (Expo)', url: 'https://exp.host/', modo: 'opaco' },
    { id: 'sms_twilio', nombre: 'SMS (candidato: Twilio)', url: 'https://api.twilio.com/', modo: 'opaco' },
  ];

  function ahora() {
    return window.performance && performance.now ? performance.now() : Date.now();
  }

  function conLimite(promesa) {
    return new Promise(function (resolver, rechazar) {
      var t = setTimeout(function () {
        rechazar(new Error('tiempo_agotado'));
      }, LIMITE_MS);
      promesa.then(
        function (v) {
          clearTimeout(t);
          resolver(v);
        },
        function (e) {
          clearTimeout(t);
          rechazar(e);
        },
      );
    });
  }

  function probar(p) {
    var inicio = ahora();
    var url = p.url + (p.url.indexOf('?') < 0 ? '?' : '&') + 'd=' + Date.now();
    var fin = function (r) {
      r.id = p.id;
      r.modo = p.modo;
      r.ms = Math.round(ahora() - inicio);
      return r;
    };
    if (p.modo === 'imagen') {
      return conLimite(
        new Promise(function (resolver, rechazar) {
          var img = new Image();
          img.onload = function () {
            resolver();
          };
          img.onerror = function () {
            rechazar(new Error('no_carga'));
          };
          img.src = url;
        }),
      ).then(
        function () {
          return fin({ ok: true });
        },
        function (e) {
          return fin({ ok: false, error: String(e.message || e) });
        },
      );
    }
    var opciones = { cache: 'no-store', credentials: p.url.charAt(0) === '/' ? 'same-origin' : 'omit' };
    if (p.modo === 'opaco') opciones.mode = 'no-cors';
    return conLimite(fetch(url, opciones))
      .then(function (r) {
        if (p.modo === 'opaco') return fin({ ok: true });
        return r.arrayBuffer().then(function (cuerpo) {
          var res = fin({ ok: r.ok, estado: r.status });
          if (p.bytes && r.ok) res.kbps = Math.round((cuerpo.byteLength * 8) / Math.max(res.ms, 1));
          return res;
        });
      })
      .catch(function (e) {
        return fin({ ok: false, error: String((e && e.message) || e).slice(0, 200) });
      });
  }

  function texto(r) {
    if (!r.ok) return r.error === 'tiempo_agotado' ? 'Sin respuesta en 20 s' : 'No se llega';
    if (r.kbps) return 'Bien · ' + r.kbps + ' kbit/s';
    if (r.modo === 'opaco') return 'Contesta';
    return 'Bien';
  }

  function pintar(filas) {
    var cuerpo = document.getElementById('resultados');
    cuerpo.textContent = '';
    filas.forEach(function (f) {
      var tr = document.createElement('tr');
      var a = document.createElement('td');
      a.textContent = f.nombre;
      var b = document.createElement('td');
      b.textContent = f.r ? texto(f.r) : 'Probando…';
      if (f.r) b.className = f.r.ok ? 'bien' : 'mal';
      var c = document.createElement('td');
      c.textContent = f.r ? (f.r.ms / 1000).toFixed(1) + ' s' : '';
      tr.appendChild(a);
      tr.appendChild(b);
      tr.appendChild(c);
      cuerpo.appendChild(tr);
    });
  }

  function empezar(evento) {
    evento.preventDefault();
    var formulario = evento.target;
    var boton = document.getElementById('empezar');
    var estado = document.getElementById('estado');
    var red = (formulario.querySelector('input[name="red"]:checked') || {}).value || 'desconocida';
    boton.disabled = true;
    estado.textContent = 'Probando… no cierre la página.';
    var filas = PRUEBAS.map(function (p) {
      return { nombre: p.nombre, r: null };
    });
    pintar(filas);
    // Una a una: así una conexión lenta no mezcla los tiempos.
    var resultados = [];
    PRUEBAS.reduce(function (cadena, p, i) {
      return cadena.then(function () {
        return probar(p).then(function (r) {
          resultados.push(r);
          filas[i].r = r;
          pintar(filas);
        });
      });
    }, Promise.resolve())
      .then(function () {
        estado.textContent = 'Enviando el resultado…';
        return conLimite(
          fetch('/api/v1/diagnostico', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              red: red,
              operador: formulario.operador.value.trim() || undefined,
              nota: formulario.nota.value.trim() || undefined,
              navegador: navigator.userAgent.slice(0, 300),
              pruebas: resultados,
            }),
          }),
        );
      })
      .then(function (r) {
        estado.textContent = r.ok
          ? 'Listo. Resultado guardado. ¡Gracias! Puede repetirlo con otra conexión.'
          : 'Las pruebas terminaron, pero no se pudo guardar el resultado (' + r.status + ').';
      })
      .catch(function () {
        estado.textContent =
          'Las pruebas terminaron, pero no se pudo guardar el resultado. Haga una captura de pantalla.';
      })
      .then(function () {
        boton.disabled = false;
      });
  }

  document.addEventListener('DOMContentLoaded', function () {
    document.getElementById('formulario').addEventListener('submit', empezar);
  });
})();
