'use client'
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const fragmentShaderRaw = `
precision mediump float;

uniform sampler2D tex;
uniform float texWidth;
uniform float texHeight;

uniform vec3 keyColor;
uniform float similarity;
uniform float smoothness;
uniform float spill;

vec2 RGBtoUV(vec3 rgb) {
  return vec2(
    rgb.r * -0.169 + rgb.g * -0.331 + rgb.b *  0.5    + 0.5,
    rgb.r *  0.5   + rgb.g * -0.419 + rgb.b * -0.081  + 0.5
  );
}

vec4 ProcessChromaKey(vec2 texCoord) {
  vec4 rgba = texture2D(tex, texCoord);
  float chromaDist = distance(RGBtoUV(texture2D(tex, texCoord).rgb), RGBtoUV(keyColor));
  float baseMask = chromaDist - similarity;
  float fullMask = pow(clamp(baseMask / smoothness, 0., 1.), 1.5);
  rgba.a = fullMask;
  float spillVal = pow(clamp(baseMask / spill, 0., 1.), 1.5);
  float desat = clamp(rgba.r * 0.2126 + rgba.g * 0.7152 + rgba.b * 0.0722, 0., 1.);
  rgba.rgb = mix(vec3(desat, desat, desat), rgba.rgb, spillVal);
  return rgba;
}

void main(void) {
  vec2 texCoord = vec2(gl_FragCoord.x/texWidth, 1.0 - (gl_FragCoord.y/texHeight));
  gl_FragColor = ProcessChromaKey(texCoord);
}
`;

function init(gl) {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, "attribute vec2 c; void main(void) { gl_Position=vec4(c, 0.0, 1.0); }");
    gl.compileShader(vs);

    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fragmentShaderRaw);
    gl.compileShader(fs);

    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
        console.error(gl.getShaderInfoLog(fs));
    }

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 1, -1, -1, 1, -1, 1, 1]), gl.STATIC_DRAW);

    const coordLoc = gl.getAttribLocation(prog, "c");
    gl.vertexAttribPointer(coordLoc, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(coordLoc);

    gl.activeTexture(gl.TEXTURE0);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);

    return prog;
}

function hexColorToRGBPct(hex) {
    const match = hex.match(/^#([0-9a-f]{6})$/i);
    if (!match) return [0, 0, 0];
    const hexNum = match[1];
    return [
        parseInt(hexNum.substr(0, 2), 16) / 255,
        parseInt(hexNum.substr(2, 2), 16) / 255,
        parseInt(hexNum.substr(4, 2), 16) / 255,
    ];
}

function startProcessing(video, canvas, wgl, getConfig) {
    const { gl, prog } = wgl;

    const texLoc = gl.getUniformLocation(prog, "tex");
    const texWidthLoc = gl.getUniformLocation(prog, "texWidth");
    const texHeightLoc = gl.getUniformLocation(prog, "texHeight");
    const keyColorLoc = gl.getUniformLocation(prog, "keyColor");
    const similarityLoc = gl.getUniformLocation(prog, "similarity");
    const smoothnessLoc = gl.getUniformLocation(prog, "smoothness");
    const spillLoc = gl.getUniformLocation(prog, "spill");

    function render() {
        if (wgl.stopped) return;

        if (video.videoWidth !== canvas.width) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            gl.viewport(0, 0, video.videoWidth, video.videoHeight);
        }

        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
        gl.uniform1i(texLoc, 0);
        gl.uniform1f(texWidthLoc, video.videoWidth);
        gl.uniform1f(texHeightLoc, video.videoHeight);

        const config = getConfig();
        gl.uniform3f(keyColorLoc, config.keycolor[0], config.keycolor[1], config.keycolor[2]);
        gl.uniform1f(similarityLoc, config.similarity);
        gl.uniform1f(smoothnessLoc, config.smoothness);
        gl.uniform1f(spillLoc, config.spill);

        gl.drawArrays(gl.TRIANGLE_FAN, 0, 4);

        if (wgl.useRequestVideoFrameCallback && wgl.requestVideoFrameCallbackIsAvailable) {
            video.requestVideoFrameCallback(render);
        } else {
            setTimeout(() => requestAnimationFrame(render), 1000 / 24);
        }
    }

    render();
}

export default function ArVideo({ onReset }) {
    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const cameraRef = useRef(null);
    const wglRef = useRef(null);
    
    // Enhanced state for 3D positioning
    const [deviceOrientation, setDeviceOrientation] = useState({ alpha: 0, beta: 0, gamma: 0 });
    const [isPlaced, setIsPlaced] = useState(false);
    const [avatarPosition, setAvatarPosition] = useState({ x: 50, y: 50, scale: 1 });
    const [showInstructions, setShowInstructions] = useState(true);
    const [autoPlaced, setAutoPlaced] = useState(false);
    const [soundEnabled, setSoundEnabled] = useState(false);

    // Device orientation tracking
    useEffect(() => {
        const handleOrientation = (event) => {
            setDeviceOrientation({
                alpha: event.alpha || 0, // Z axis
                beta: event.beta || 0,   // X axis
                gamma: event.gamma || 0  // Y axis
            });
        };

        const requestPermission = async () => {
            if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
                try {
                    const permission = await DeviceOrientationEvent.requestPermission();
                    if (permission === 'granted') {
                        window.addEventListener('deviceorientation', handleOrientation);
                    }
                } catch (error) {
                    console.log('Device orientation permission denied');
                }
            } else {
                // For non-iOS devices
                window.addEventListener('deviceorientation', handleOrientation);
            }
        };

        requestPermission();

        return () => {
            window.removeEventListener('deviceorientation', handleOrientation);
        };
    }, []);

    // Enhanced WebGL setup
    useEffect(() => {
        if (!canvasRef.current || !videoRef.current) return;

        const gl = canvasRef.current.getContext("webgl", {
            premultipliedAlpha: false,
        });
        if (!gl) throw new Error("WebGL init failed");

        const prog = init(gl);
        const video = videoRef.current;

        video.play().catch((err) => {
            console.warn("Autoplay failed", err);
        });

        const wgl = {
            gl,
            prog,
            stopped: false,
            useRequestVideoFrameCallback: true,
            requestVideoFrameCallbackIsAvailable: "requestVideoFrameCallback" in video,
            start: () => {
                const getConfig = () => {
                    const defaults = {
                        keycolor: "#11ff05",
                        similarity: 0.4,
                        smoothness: 0.08,
                        spill: 0.1,
                    };
                    return {
                        ...defaults,
                        keycolor: hexColorToRGBPct(defaults.keycolor),
                    };
                };
                startProcessing(video, canvasRef.current, wgl, getConfig);
            },
            stop: () => {
                wgl.stopped = true;
            },
        };

        wglRef.current = wgl;
        wgl.start();

        return () => {
            wgl.stop();
            gl.deleteProgram(prog);
        };
    }, []);

    // Camera setup with enhanced constraints
    useEffect(() => {
        navigator.mediaDevices
            .getUserMedia({
                video: { 
                    facingMode: { ideal: 'environment' },
                    width: { ideal: 1920 },
                    height: { ideal: 1080 }
                },
                audio: false,
            })
            .then((stream) => {
                if (cameraRef.current) {
                    cameraRef.current.srcObject = stream;
                }
            })
            .catch((err) => {
                console.error('Camera access error:', err);
            });
    }, []);

    const unmuteAndPlay = () => {
        const video = videoRef.current;
        if (video) {
            console.log('Attempting to enable voice...');
            video.muted = false;
            video.volume = 1.0; // Set volume to 100% for maximum clarity
            
            // Force video to current time to restart audio
            video.currentTime = video.currentTime;
            
            video.play().then(() => {
                console.log('✅ Avatar voice enabled successfully - Audio should be playing');
                setSoundEnabled(true);
                
                // Double-check audio is actually playing
                setTimeout(() => {
                    if (!video.paused && !video.muted) {
                        console.log('🔊 Audio confirmed playing at volume:', video.volume);
                    } else {
                        console.log('⚠️ Audio may not be playing - retrying...');
                        video.play();
                    }
                }, 100);
                
            }).catch((error) => {
                console.log('❌ Audio play failed:', error);
                console.log('Retrying audio activation...');
                
                // Multiple retry attempts
                setTimeout(() => {
                    video.muted = false;
                    video.volume = 1.0;
                    video.play();
                }, 500);
                
                setTimeout(() => {
                    video.muted = false;
                    video.volume = 1.0;
                    video.play();
                }, 1000);
            });
        } else {
            console.log('❌ Video element not found for audio activation');
        }
    };

    // Auto-enable sound when avatar is placed - immediate activation for demo-like experience
    useEffect(() => {
        if (isPlaced && videoRef.current && !soundEnabled) {
            setTimeout(() => {
                unmuteAndPlay();
            }, 500); // Shorter delay for immediate voice activation
        }
    }, [isPlaced, soundEnabled]);

    // Automatic object detection and placement
    useEffect(() => {
        if (!isPlaced && !autoPlaced && cameraRef.current) {
            // Auto-place avatar after 3 seconds if user hasn't placed it manually
            const autoPlaceTimer = setTimeout(() => {
                // Place avatar at center-bottom for better object interaction - increased size
                const autoPosition = { x: 50, y: 65, scale: 1.0 };
                setAvatarPosition(autoPosition);
                setIsPlaced(true);
                setAutoPlaced(true);
                setShowInstructions(false);
            }, 3000);

            return () => clearTimeout(autoPlaceTimer);
        }
    }, [isPlaced, autoPlaced]);

    const handleScreenTap = (event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const x = ((event.clientX - rect.left) / rect.width) * 100;
        const y = ((event.clientY - rect.top) / rect.height) * 100;
        
        // Smart positioning based on tap location - increased sizes for better visibility
        let scale = 0.9; // Base larger size
        if (y > 70) scale = 1.2; // Larger if placed at bottom (on table/floor)
        else if (y < 30) scale = 0.7; // Smaller if placed at top (on wall)
        
        setAvatarPosition({ x, y, scale });
        setIsPlaced(true);
        setAutoPlaced(false); // Reset auto-placed flag
        setShowInstructions(false);
    };

    const handleReposition = () => {
        setIsPlaced(false);
        setAutoPlaced(false);
        setShowInstructions(true);
        setSoundEnabled(false);
        // Mute the video when repositioning
        if (videoRef.current) {
            videoRef.current.muted = true;
        }
    };

    // Calculate avatar transform based on device orientation
    const getAvatarTransform = () => {
        if (!isPlaced) return {};
        
        const { alpha, beta, gamma } = deviceOrientation;
        
        // Convert orientation to transform values
        const rotateX = beta * 0.1; // Tilt forward/backward
        const rotateY = gamma * 0.1; // Tilt left/right
        const rotateZ = alpha * 0.05; // Compass rotation
        
        // Adjust position based on orientation for parallax effect
        const offsetX = gamma * 0.2;
        const offsetY = beta * 0.2;
        
        return {
            transform: `
                translate(${avatarPosition.x + offsetX}%, ${avatarPosition.y + offsetY}%) 
                translate(-50%, -50%) 
                rotateX(${rotateX}deg) 
                rotateY(${rotateY}deg) 
                rotateZ(${rotateZ}deg)
                scale(${avatarPosition.scale})
            `,
            transition: 'transform 0.1s ease-out'
        };
    };

    return (
        <>
            <div className="fixed inset-0 z-0 flex items-center justify-center bg-black">
                {/* Live camera feed */}
                <video
                    ref={cameraRef}
                    autoPlay
                    muted
                    playsInline
                    className="absolute top-0 left-0 w-full h-full object-cover z-0"
                />

                {/* Interactive overlay for placement */}
                <div 
                    className="absolute top-0 left-0 w-full h-full z-20 cursor-crosshair"
                    onClick={handleScreenTap}
                />

                {/* Avatar with chroma key removal */}
                <canvas
                    className="absolute top-0 left-0 z-30 pointer-events-none"
                    ref={canvasRef}
                    style={{
                        ...getAvatarTransform(),
                        width: isPlaced ? "35%" : "100%",
                        height: isPlaced ? "auto" : "100%",
                        maxWidth: isPlaced ? "300px" : "none",
                        maxHeight: isPlaced ? "350px" : "none",
                        left: isPlaced ? `${avatarPosition.x}%` : "0",
                        top: isPlaced ? `${avatarPosition.y}%` : "0",
                        transform: isPlaced ? getAvatarTransform().transform : "none",
                        transition: getAvatarTransform().transition
                    }}
                />

                {/* Ground shadow effect */}
                {isPlaced && (
                    <div 
                        className="absolute z-25 pointer-events-none"
                        style={{
                            left: `${avatarPosition.x}%`,
                            top: `${avatarPosition.y + 15}%`,
                            transform: 'translate(-50%, -50%)',
                            width: '200px',
                            height: '50px',
                            background: 'radial-gradient(ellipse, rgba(0,0,0,0.3) 0%, transparent 70%)',
                            borderRadius: '50%'
                        }}
                    />
                )}
            </div>

            {/* Instructions overlay */}
            {showInstructions && (
                <div className="fixed inset-0 z-40 flex items-center justify-center pointer-events-none">
                    <div className="bg-black/70 text-white p-6 rounded-lg text-center max-w-sm mx-4">
                        <div className="text-lg font-semibold mb-2">🎯 AR Holo-Twin</div>
                        <div className="text-sm mb-2">
                            {autoPlaced ? "Avatar auto-placed! Tap to reposition" : "Tap anywhere to place your avatar"}
                        </div>
                        <div className="text-xs opacity-75">
                            {autoPlaced ? "Or wait for auto-placement in 3 seconds" : "Move your phone to see the avatar respond"}
                        </div>
                        <div className="text-xs opacity-60 mt-2">
                            💡 Tap bottom for larger size, top for smaller
                        </div>
                    </div>
                </div>
            )}

            {/* Status indicators */}
            {isPlaced && (
                <div className="fixed top-4 left-4 z-50 bg-green-600/80 text-white px-3 py-1 rounded text-sm flex items-center gap-2">
                    ✓ Avatar Active
                    {soundEnabled && <span className="text-xs">🔊</span>}
                </div>
            )}

            <div className="fixed top-4 right-4 z-50 bg-black/60 text-white px-3 py-1 rounded text-xs">
                Size: {Math.round(avatarPosition.scale * 100)}%
            </div>

            {/* Hidden video element */}
            <video
                ref={videoRef}
                src={'video/arvideo.mp4'}
                crossOrigin="anonymous"
                loop
                muted
                autoPlay
                playsInline
                preload="metadata"
                onLoadedMetadata={() => {
                    console.log('Video loaded with audio tracks:', videoRef.current?.audioTracks?.length || 'unknown');
                }}
                style={{ display: "none" }}
            />

            {/* Controls */}
            <Link href={'https://tymortech.com/leads/'} target="_blank" className="absolute bottom-20 left-5 btn bg-[#ff4500] border-none text-white px-4 py-2 rounded-lg">
                Contact us
            </Link>

            <div className="fixed bottom-4 left-0 w-full flex justify-center gap-3">
                <button
                    onClick={unmuteAndPlay}
                    className={`btn border-none text-white px-4 py-2 rounded-lg ${
                        soundEnabled ? 'bg-green-600' : 'bg-[#ff4500]'
                    }`}
                >
                    {soundEnabled ? '🔊 Voice Active' : '🔇 Enable Voice'}
                </button>
                
                {isPlaced && (
                    <button
                        onClick={handleReposition}
                        className="btn bg-blue-600 border-none text-white px-4 py-2 rounded-lg"
                    >
                        📍 Reposition
                    </button>
                )}

                {onReset && (
                    <button
                        onClick={onReset}
                        className="btn bg-gray-600 border-none text-white px-4 py-2 rounded-lg"
                    >
                        🔄 New QR
                    </button>
                )}
            </div>
        </>
    );
}
