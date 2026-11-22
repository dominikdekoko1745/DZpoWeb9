import React, { useState, useEffect, useRef } from 'react';

const SIGNALING_URL = 'wss://inai-col3.fishrungames.com/signaling/';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export const VideoInterview: React.FC = () => {
  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [callStatus, setCallStatus] = useState<string>('Ожидание начала звонка');
  const [isMicOn, setIsMicOn] = useState<boolean>(true);
  const [isCamOn, setIsCamOn] = useState<boolean>(true);
  const [isMediaReady, setIsMediaReady] = useState<boolean>(false);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);

  // Закрытие текущего P2P-соединения (например, при сбросе или выходе собеседника)
  const cleanupPeerConnection = () => {
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
  };

  // Создание нового RTCPeerConnection
  const createPeerConnection = () => {
    cleanupPeerConnection();

    const pc = new RTCPeerConnection(ICE_SERVERS);

    // Добавляем локальные аудио- и видеодорожки в соединение
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current!);
      });
    }

    // Когда приходят медиапотоки от собеседника — выводим во второе видеоокно
    pc.ontrack = (event) => {
      if (remoteVideoRef.current && event.streams[0]) {
        remoteVideoRef.current.srcObject = event.streams[0];
        setCallStatus('Собеседование идёт');
      }
    };

    // Отправка ICE-кандидатов собеседнику через signaling-сервер
    pc.onicecandidate = (event) => {
      if (event.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'ice-candidate',
            candidate: event.candidate,
          })
        );
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        setCallStatus('Соединение с собеседником прервано');
        cleanupPeerConnection();
      }
    };

    pcRef.current = pc;
    return pc;
  };

  // 1. Запрашиваем доступ к камере и микрофону при загрузке
  useEffect(() => {
    let isMounted = true;

    const initMedia = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });
        if (!isMounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
        setIsMediaReady(true);
      } catch (err) {
        console.error('Ошибка доступа к камере/микрофону:', err);
        setCallStatus('Нет доступа к камере или микрофону');
      }
    };

    initMedia();

    return () => {
      isMounted = false;
      localStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  // 2. Подключаемся к signaling WebSocket серверу
  useEffect(() => {
    const ws = new WebSocket(SIGNALING_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsStatus('connected');
    };

    ws.onclose = () => {
      setWsStatus('disconnected');
      cleanupPeerConnection();
    };

    ws.onerror = () => {
      setWsStatus('disconnected');
    };

    ws.onmessage = async (event) => {
      try {
        const data = JSON.parse(event.data);

        if (data.type === 'peer-left') {
          setCallStatus('Собеседник отключился');
          cleanupPeerConnection();
          return;
        }

        if (data.type === 'offer') {
          setCallStatus('Входящий звонок, подключение...');
          const pc = createPeerConnection();
          await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          ws.send(
            JSON.stringify({
              type: 'answer',
              answer,
            })
          );
        } else if (data.type === 'answer') {
          if (pcRef.current) {
            await pcRef.current.setRemoteDescription(
              new RTCSessionDescription(data.answer)
            );
          }
        } else if (data.type === 'ice-candidate') {
          if (pcRef.current && data.candidate) {
            await pcRef.current.addIceCandidate(
              new RTCIceCandidate(data.candidate)
            );
          }
        }
      } catch (err) {
        console.error('Ошибка обработки signaling-сообщения:', err);
      }
    };

    return () => {
      cleanupPeerConnection();
      ws.close();
    };
  }, []);

  // Инициация звонка (создание Offer)
  const startCall = async () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    setCallStatus('Вызов собеседника...');

    const pc = createPeerConnection();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    wsRef.current.send(
      JSON.stringify({
        type: 'offer',
        offer,
      })
    );
  };

  // Завершить звонок
  const hangUp = () => {
    cleanupPeerConnection();
    setCallStatus('Звонок завершён');
  };

  // Вкл / Выкл микрофон
  const toggleMic = () => {
    if (!localStreamRef.current) return;
    localStreamRef.current.getAudioTracks().forEach((track) => {
      track.enabled = !track.enabled;
      setIsMicOn(track.enabled);
    });
  };

  // Вкл / Выкл камеру
  const toggleCam = () => {
    if (!localStreamRef.current) return;
    localStreamRef.current.getVideoTracks().forEach((track) => {
      track.enabled = !track.enabled;
      setIsCamOn(track.enabled);
    });
  };

  return (
    <div style={{ maxWidth: '960px', margin: '0 auto', padding: '20px', color: '#fff', fontFamily: 'sans-serif' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', borderBottom: '1px solid #333', paddingBottom: '12px' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.8rem', color: '#ff4655' }}>Видеособеседование 1 на 1</h1>
          <p style={{ margin: '4px 0 0', color: '#aaa', fontSize: '14px' }}>Статус: {callStatus}</p>
        </div>
        <div style={{ fontSize: '13px', padding: '6px 12px', borderRadius: '20px', background: '#1c1c1e', border: '1px solid #333' }}>
          Signaling:{' '}
          <span style={{ color: wsStatus === 'connected' ? '#4cd964' : '#ff4655', fontWeight: 'bold' }}>
            {wsStatus === 'connected' ? '● Подключено' : wsStatus === 'connecting' ? 'Подключение...' : '✕ Отключено'}
          </span>
        </div>
      </header>

      {/* Сетка с двумя видеоокнами */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px', marginBottom: '20px' }}>
        {/* Локальное видео */}
        <div style={{ position: 'relative', background: '#1c1c1e', borderRadius: '12px', overflow: 'hidden', aspectRatio: '16 / 9', border: '1px solid #333' }}>
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }}
          />
          <span style={{ position: 'absolute', bottom: '10px', left: '10px', background: 'rgba(0,0,0,0.65)', padding: '4px 10px', borderRadius: '6px', fontSize: '12px' }}>
            Вы {!isCamOn && '(Камера выкл.)'} {!isMicOn && '(Микрофон выкл.)'}
          </span>
        </div>

        {/* Видео собеседника */}
        <div style={{ position: 'relative', background: '#1c1c1e', borderRadius: '12px', overflow: 'hidden', aspectRatio: '16 / 9', border: '1px solid #333' }}>
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
          <span style={{ position: 'absolute', bottom: '10px', left: '10px', background: 'rgba(0,0,0,0.65)', padding: '4px 10px', borderRadius: '6px', fontSize: '12px' }}>
            Собеседник
          </span>
        </div>
      </div>

      {/* Панель управления */}
      <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <button
          onClick={startCall}
          disabled={wsStatus !== 'connected' || !isMediaReady}
          style={{ padding: '12px 24px', background: '#4cd964', color: '#000', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '15px' }}
        >
          Позвонить
        </button>

        <button
          onClick={hangUp}
          style={{ padding: '12px 24px', background: '#ff4655', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '15px' }}
        >
          Завершить
        </button>

        <button
          onClick={toggleMic}
          style={{ padding: '12px 18px', background: isMicOn ? '#2c2c2e' : '#555', color: '#fff', border: '1px solid #444', borderRadius: '8px', cursor: 'pointer' }}
        >
          {isMicOn ? 'Микрофон: ВКЛ' : 'Микрофон: ВЫКЛ'}
        </button>

        <button
          onClick={toggleCam}
          style={{ padding: '12px 18px', background: isCamOn ? '#2c2c2e' : '#555', color: '#fff', border: '1px solid #444', borderRadius: '8px', cursor: 'pointer' }}
        >
          {isCamOn ? 'Камера: ВКЛ' : 'Камера: ВЫКЛ'}
        </button>
      </div>
    </div>
  );
};