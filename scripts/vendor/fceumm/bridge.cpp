/* Orcade's FCEUmm bridge. Distributed with the core under GPL-2.0-or-later. */
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <vector>

#include <emscripten/emscripten.h>
#include <libretro.h>

namespace {

constexpr unsigned kFrameWidth = 256;
constexpr unsigned kFrameHeight = 240;

std::vector<uint8_t> romOwned;
std::vector<uint8_t> frameBuffer;
std::vector<int16_t> audioBuffer;
std::vector<uint8_t> stateBuffer;
std::vector<uint8_t> batteryBaseline;
retro_game_info_ext gameInfoExt{};
bool gameInfoExtActive = false;
bool coreInitialised = false;
bool gameLoaded = false;
uint8_t inputMask = 0;
retro_pixel_format activePixelFormat = RETRO_PIXEL_FORMAT_0RGB1555;
float frameFps = 60.0988f;
unsigned frameSampleRate = 48000;
unsigned frameWidth = kFrameWidth;
unsigned frameHeight = kFrameHeight;

const retro_variable kPinnedVariables[] = {
	{"fceumm_region", "Auto"},
	{"fceumm_aspect", "PP"},
	{"fceumm_palette", "default"},
	{"fceumm_overscan", "disabled"},
	{"fceumm_overscan_h_left", "0"},
	{"fceumm_overscan_h_right", "0"},
	{"fceumm_overscan_v_top", "0"},
	{"fceumm_overscan_v_bottom", "0"},
	{"fceumm_ntsc_filter", "disabled"},
	{"fceumm_up_down_allowed", "disabled"},
	{"fceumm_nospritelimit", "disabled"},
	{"fceumm_sndquality", "Low"},
	{"fceumm_sndrate_hint", "48KHz"},
	{"fceumm_turbo_enable", "None"},
	{"fceumm_hdpacks", "disabled"},
	{nullptr, nullptr},
};

void captureGeometry(const retro_game_geometry& geometry)
{
	frameWidth = geometry.base_width;
	frameHeight = geometry.base_height;
}

void logBridge(enum retro_log_level level, const char* fmt, ...)
{
	if (level < RETRO_LOG_WARN)
		return;
	std::printf("[fceumm] ");
	va_list args;
	va_start(args, fmt);
	std::vprintf(fmt, args);
	va_end(args);
	std::printf("\n");
}

bool environCallback(unsigned cmd, void* data)
{
	switch (cmd) {
	case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: {
		auto* format = static_cast<retro_pixel_format*>(data);
		if (*format == RETRO_PIXEL_FORMAT_XRGB8888 || *format == RETRO_PIXEL_FORMAT_RGB565) {
			activePixelFormat = *format;
			return true;
		}
		return false;
	}
	case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO: {
		const auto* info = static_cast<const retro_system_av_info*>(data);
		captureGeometry(info->geometry);
		frameFps = info->timing.fps;
		frameSampleRate = static_cast<unsigned>(info->timing.sample_rate);
		return true;
	}
	case RETRO_ENVIRONMENT_SET_GEOMETRY:
		captureGeometry(*static_cast<const retro_game_geometry*>(data));
		return true;
	case RETRO_ENVIRONMENT_GET_VARIABLE: {
		auto* variable = static_cast<retro_variable*>(data);
		for (const retro_variable* pinned = kPinnedVariables; pinned->key; ++pinned) {
			if (std::strcmp(variable->key, pinned->key) == 0) {
				variable->value = pinned->value;
				return true;
			}
		}
		return false;
	}
	case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE:
		*static_cast<bool*>(data) = false;
		return true;
	case RETRO_ENVIRONMENT_GET_LOG_INTERFACE:
		static_cast<retro_log_callback*>(data)->log = logBridge;
		return true;
	case RETRO_ENVIRONMENT_GET_GAME_INFO_EXT:
		if (!gameInfoExtActive)
			return false;
		*static_cast<retro_game_info_ext**>(data) = &gameInfoExt;
		return true;
	case RETRO_ENVIRONMENT_SET_CONTENT_INFO_OVERRIDE:
	case RETRO_ENVIRONMENT_SET_VARIABLES:
	case RETRO_ENVIRONMENT_SET_VARIABLE:
	case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_V2:
	case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_DISPLAY:
	case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_UPDATE_DISPLAY_CALLBACK:
	case RETRO_ENVIRONMENT_SET_CONTROLLER_INFO:
	case RETRO_ENVIRONMENT_SET_INPUT_DESCRIPTORS:
	case RETRO_ENVIRONMENT_SET_MEMORY_MAPS:
	case RETRO_ENVIRONMENT_SET_PERFORMANCE_LEVEL:
	case RETRO_ENVIRONMENT_SET_SUPPORT_ACHIEVEMENTS:
	case RETRO_ENVIRONMENT_SET_MESSAGE:
	case RETRO_ENVIRONMENT_SET_MESSAGE_EXT:
		return true;
	case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
	case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY:
		*static_cast<const char**>(data) = nullptr;
		return false;
	default:
		return false;
	}
}

void videoCallback(const void* data, unsigned width, unsigned height, size_t pitch)
{
	if (!data || frameBuffer.empty())
		return;
	const unsigned copyWidth = width < kFrameWidth ? width : kFrameWidth;
	const unsigned copyHeight = height < kFrameHeight ? height : kFrameHeight;
	const auto* bytes = static_cast<const uint8_t*>(data);
	for (unsigned y = 0; y < copyHeight; ++y) {
		const uint8_t* sourceRow = bytes + y * pitch;
		uint8_t* targetRow = frameBuffer.data() + y * kFrameWidth * 4;
		for (unsigned x = 0; x < copyWidth; ++x) {
			uint8_t* target = targetRow + x * 4;
			if (activePixelFormat == RETRO_PIXEL_FORMAT_RGB565) {
				uint16_t pixel;
				std::memcpy(&pixel, sourceRow + x * 2, sizeof(pixel));
				target[0] = static_cast<uint8_t>(((pixel >> 11) & 0x1f) * 255 / 31);
				target[1] = static_cast<uint8_t>(((pixel >> 5) & 0x1f) * 255 / 31);
				target[2] = static_cast<uint8_t>((pixel & 0x1f) * 255 / 31);
			} else {
				uint32_t pixel;
				std::memcpy(&pixel, sourceRow + x * 4, sizeof(pixel));
				target[0] = static_cast<uint8_t>((pixel >> 16) & 0xff);
				target[1] = static_cast<uint8_t>((pixel >> 8) & 0xff);
				target[2] = static_cast<uint8_t>(pixel & 0xff);
			}
			target[3] = 0xff;
		}
	}
}

size_t audioCallback(const int16_t* data, size_t frames)
{
	if (data && frames)
		audioBuffer.insert(audioBuffer.end(), data, data + frames * 2);
	return frames;
}

void inputPollCallback()
{
}

int16_t inputStateCallback(unsigned port, unsigned device, unsigned index, unsigned id)
{
	if (port != 0 || device != RETRO_DEVICE_JOYPAD || index != 0)
		return 0;
	unsigned bit;
	switch (id) {
	case RETRO_DEVICE_ID_JOYPAD_A:
		bit = 0;
		break;
	case RETRO_DEVICE_ID_JOYPAD_B:
		bit = 1;
		break;
	case RETRO_DEVICE_ID_JOYPAD_SELECT:
		bit = 2;
		break;
	case RETRO_DEVICE_ID_JOYPAD_START:
		bit = 3;
		break;
	case RETRO_DEVICE_ID_JOYPAD_UP:
		bit = 4;
		break;
	case RETRO_DEVICE_ID_JOYPAD_DOWN:
		bit = 5;
		break;
	case RETRO_DEVICE_ID_JOYPAD_LEFT:
		bit = 6;
		break;
	case RETRO_DEVICE_ID_JOYPAD_RIGHT:
		bit = 7;
		break;
	default:
		return 0;
	}
	return (inputMask & (1u << bit)) ? 1 : 0;
}

uint8_t* batteryPointer()
{
	return static_cast<uint8_t*>(retro_get_memory_data(RETRO_MEMORY_SAVE_RAM));
}

} // namespace

extern "C" {
unsigned nes_battery_size();
}

extern "C" {

EMSCRIPTEN_KEEPALIVE bool nes_boot(const uint8_t* rom, unsigned romSize, const uint8_t* battery, unsigned batterySize)
{
	if (coreInitialised || !rom || !romSize)
		return false;
	romOwned.assign(rom, rom + romSize);
	frameBuffer.assign(kFrameWidth * kFrameHeight * 4, 0);
	gameInfoExt = {"game.nes", nullptr, nullptr, nullptr, "game", "nes", nullptr, romOwned.data(), romSize, false, false};
	retro_set_environment(environCallback);
	retro_set_video_refresh(videoCallback);
	retro_set_audio_sample_batch(audioCallback);
	retro_set_input_poll(inputPollCallback);
	retro_set_input_state(inputStateCallback);
	retro_init();
	coreInitialised = true;
	retro_game_info info{"game.nes", romOwned.data(), romSize, nullptr};
	gameInfoExtActive = true;
	const bool loaded = retro_load_game(&info);
	gameInfoExtActive = false;
	if (!loaded)
		return false;
	gameLoaded = true;
	retro_system_av_info avInfo{};
	retro_get_system_av_info(&avInfo);
	captureGeometry(avInfo.geometry);
	frameFps = avInfo.timing.fps;
	frameSampleRate = static_cast<unsigned>(avInfo.timing.sample_rate);
	const unsigned capacity = static_cast<unsigned>(nes_battery_size());
	uint8_t* memory = batteryPointer();
	if (memory && capacity) {
		if (battery && batterySize)
			std::memcpy(memory, battery, batterySize < capacity ? batterySize : capacity);
		else
			std::memset(memory, 0, capacity);
		batteryBaseline.assign(memory, memory + capacity);
	}
	return true;
}

EMSCRIPTEN_KEEPALIVE void nes_shutdown()
{
	if (gameLoaded)
		retro_unload_game();
	gameLoaded = false;
	if (coreInitialised)
		retro_deinit();
	coreInitialised = false;
	romOwned.clear();
	romOwned.shrink_to_fit();
	frameBuffer.clear();
	audioBuffer.clear();
	stateBuffer.clear();
	batteryBaseline.clear();
	inputMask = 0;
}

EMSCRIPTEN_KEEPALIVE bool nes_frame(uint8_t buttons)
{
	if (!gameLoaded)
		return false;
	inputMask = buttons;
	audioBuffer.clear();
	retro_run();
	return true;
}

EMSCRIPTEN_KEEPALIVE const uint8_t* nes_frame_pixels()
{
	return frameBuffer.data();
}

EMSCRIPTEN_KEEPALIVE const int16_t* nes_audio_pcm()
{
	return audioBuffer.data();
}

EMSCRIPTEN_KEEPALIVE unsigned nes_audio_frames()
{
	return static_cast<unsigned>(audioBuffer.size() / 2);
}

EMSCRIPTEN_KEEPALIVE float nes_fps()
{
	return frameFps;
}

EMSCRIPTEN_KEEPALIVE unsigned nes_sample_rate()
{
	return frameSampleRate;
}

EMSCRIPTEN_KEEPALIVE unsigned nes_width()
{
	return frameWidth;
}

EMSCRIPTEN_KEEPALIVE unsigned nes_height()
{
	return frameHeight;
}

EMSCRIPTEN_KEEPALIVE void nes_reset()
{
	if (gameLoaded)
		retro_reset();
}

EMSCRIPTEN_KEEPALIVE unsigned nes_battery_size()
{
	return gameLoaded ? static_cast<unsigned>(retro_get_memory_size(RETRO_MEMORY_SAVE_RAM)) : 0;
}

EMSCRIPTEN_KEEPALIVE const uint8_t* nes_battery_data()
{
	uint8_t* memory = gameLoaded ? batteryPointer() : nullptr;
	return (memory && nes_battery_size()) ? memory : nullptr;
}

EMSCRIPTEN_KEEPALIVE bool nes_battery_changed()
{
	const unsigned capacity = nes_battery_size();
	const uint8_t* memory = batteryPointer();
	if (!memory || !capacity || batteryBaseline.size() != capacity)
		return false;
	return std::memcmp(memory, batteryBaseline.data(), capacity) != 0;
}

EMSCRIPTEN_KEEPALIVE void nes_battery_snapshot()
{
	const unsigned capacity = nes_battery_size();
	const uint8_t* memory = batteryPointer();
	if (memory && capacity)
		batteryBaseline.assign(memory, memory + capacity);
}

EMSCRIPTEN_KEEPALIVE bool nes_replace_battery(const uint8_t* data, unsigned size)
{
	const unsigned capacity = nes_battery_size();
	uint8_t* memory = batteryPointer();
	if (!memory || !capacity || size > capacity)
		return false;
	if (size)
		std::memcpy(memory, data, size);
	if (size < capacity)
		std::memset(memory + size, 0, capacity - size);
	return true;
}

EMSCRIPTEN_KEEPALIVE unsigned nes_save_state()
{
	if (!gameLoaded)
		return 0;
	const size_t size = retro_serialize_size();
	if (!size)
		return 0;
	stateBuffer.resize(size);
	if (!retro_serialize(stateBuffer.data(), size)) {
		stateBuffer.clear();
		return 0;
	}
	return static_cast<unsigned>(size);
}

EMSCRIPTEN_KEEPALIVE const uint8_t* nes_state_data()
{
	return stateBuffer.data();
}

EMSCRIPTEN_KEEPALIVE void nes_release_state()
{
	stateBuffer.clear();
	stateBuffer.shrink_to_fit();
}

EMSCRIPTEN_KEEPALIVE bool nes_load_state(const uint8_t* data, unsigned size)
{
	if (!gameLoaded || !data || !size)
		return false;
	return retro_unserialize(data, size);
}

} // extern "C"
