/* Orcade's melonDS bridge, distributed with the core under GPL-3.0-or-later. */
#include <algorithm>
#include <ctime>
#include <memory>
#include <new>
#include <emscripten/emscripten.h>

#include "Args.h"
#include "NDS.h"
#include "Platform.h"
#include "Savestate.h"

using namespace melonDS;

namespace {
std::unique_ptr<NDS> console;
std::unique_ptr<u8[]> pendingRom;
unsigned pendingSize;
unsigned romCapacity;
std::unique_ptr<Savestate> state;
bool saveDirty;
bool stopped;
}

void orcadeStop() { stopped = true; }
void orcadeSaveDirty() { saveDirty = true; }

extern "C" {

EMSCRIPTEN_KEEPALIVE u8* nds_allocate_rom(unsigned size)
{
    if (console || size < sizeof(NDSHeader) || size > 512u * 1024 * 1024)
        return nullptr;
    romCapacity = 1;
    while (romCapacity < size)
        romCapacity <<= 1;
    pendingRom.reset(new (std::nothrow) u8[romCapacity]);
    pendingSize = size;
    if (pendingRom)
        std::fill(pendingRom.get() + size, pendingRom.get() + romCapacity, 0);
    return pendingRom.get();
}

EMSCRIPTEN_KEEPALIVE bool nds_boot(const u8* save, unsigned size)
{
    if (!pendingRom || pendingSize < sizeof(NDSHeader))
        return false;
    NDSArgs settings; // Includes FreeBIOS and generated DS firmware.
    settings.NDSROM = NDSCart::ParseROM(std::move(pendingRom), romCapacity, nullptr);
    if (!settings.NDSROM)
        return false;
    console = std::make_unique<NDS>(std::move(settings), nullptr);
    console->Reset();
    if (size) {
        if (size != console->GetNDSSaveLength())
            return false;
        console->SetNDSSave(save, size);
    }
    const auto now = std::time(nullptr);
    if (const auto* date = std::localtime(&now)) {
        console->RTC.SetDateTime(date->tm_year + 1900, date->tm_mon + 1, date->tm_mday,
                                 date->tm_hour, date->tm_min, date->tm_sec);
    }
    console->SetupDirectBoot("game.nds");
    console->SPI.GetPowerMan()->SetBatteryLevelOkay(true);
    console->Start();
    stopped = false;
    saveDirty = false;
    return true;
}

EMSCRIPTEN_KEEPALIVE void nds_reset()
{
    console->Reset();
    console->SetupDirectBoot("game.nds");
    console->SPI.GetPowerMan()->SetBatteryLevelOkay(true);
    console->Start();
    stopped = false;
}

EMSCRIPTEN_KEEPALIVE bool nds_frame(unsigned buttons, int touchX, int touchY)
{
    console->SetKeyMask(~buttons & 0xFFF);
    if (touchX >= 0)
        console->TouchScreen(touchX, touchY);
    else
        console->ReleaseScreen();
    console->RunFrame();
    return !stopped;
}

EMSCRIPTEN_KEEPALIVE const u32* nds_screen(unsigned index)
{
    const auto& gpu = console->GPU;
    return gpu.Framebuffer[gpu.FrontBuffer][index].get();
}

EMSCRIPTEN_KEEPALIVE int nds_audio(s16* output, int frames)
{
    return console->SPU.ReadOutput(output, std::min(frames, console->SPU.GetOutputSize()));
}

EMSCRIPTEN_KEEPALIVE bool nds_take_save_dirty()
{
    const bool dirty = saveDirty;
    saveDirty = false;
    return dirty;
}

EMSCRIPTEN_KEEPALIVE const u8* nds_save_data() { return console->GetNDSSave(); }
EMSCRIPTEN_KEEPALIVE unsigned nds_save_size() { return console->GetNDSSaveLength(); }

EMSCRIPTEN_KEEPALIVE bool nds_replace_save(const u8* data, unsigned size)
{
    if (!size || size != console->GetNDSSaveLength())
        return false;
    console->SetNDSSave(data, size);
    saveDirty = true;
    return true;
}

EMSCRIPTEN_KEEPALIVE unsigned nds_save_state()
{
    state = std::make_unique<Savestate>();
    if (!console->DoSavestate(state.get()))
        return 0;
    state->Finish();
    return state->Error ? 0 : state->Length();
}

EMSCRIPTEN_KEEPALIVE const void* nds_state_data() { return state->Buffer(); }
EMSCRIPTEN_KEEPALIVE void nds_release_state() { state.reset(); }

EMSCRIPTEN_KEEPALIVE bool nds_load_state(void* data, unsigned size)
{
    Savestate incoming(data, size, false);
    return !incoming.Error && console->DoSavestate(&incoming) && !incoming.Error;
}

}
