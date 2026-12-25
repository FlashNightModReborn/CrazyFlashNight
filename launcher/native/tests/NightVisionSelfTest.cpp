#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <winrt/base.h>
#include <algorithm>
#include <cmath>
#include <cstring>
#include <vector>
#include <array>
#include <cstdio>
#include <chrono>
#include <fstream>
#include <CompositorShaders.g.h>
#include "../world-compositor/Compositor.h"
#include "../world-compositor/NightVisionStage.h"
#include "../world-compositor/CasSourceStage.h"
#include "../world-compositor/FeedbackHistory.h"
#include "../world-compositor/FrameSyncSurface.h"
using winrt::com_ptr;
using winrt::check_hresult;
namespace {
int passed=0,failed=0;
void Check(bool value,const char* label) {if(value)++passed;else{++failed;std::printf("FAIL %s\n",label);}}
com_ptr<ID3D11Buffer> Buffer(ID3D11Device* d,const float* p,UINT bytes) {
    D3D11_BUFFER_DESC b{};b.ByteWidth=bytes;b.Usage=D3D11_USAGE_DEFAULT;b.BindFlags=D3D11_BIND_CONSTANT_BUFFER;
    D3D11_SUBRESOURCE_DATA data{p,0,0};com_ptr<ID3D11Buffer> r;check_hresult(d->CreateBuffer(&b,&data,r.put()));return r;
}
std::vector<uint8_t> Read(ID3D11Device* d,ID3D11DeviceContext* c,ID3D11Texture2D* t) {
    D3D11_TEXTURE2D_DESC td{};t->GetDesc(&td);
    UINT bytes=td.Format==DXGI_FORMAT_R32G32B32A32_FLOAT?16:(td.Format==DXGI_FORMAT_R8_UNORM?1:(td.Format==DXGI_FORMAT_R8G8_UNORM?2:4));
    td.Usage=D3D11_USAGE_STAGING;td.BindFlags=0;td.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
    com_ptr<ID3D11Texture2D> staging;check_hresult(d->CreateTexture2D(&td,nullptr,staging.put()));c->CopyResource(staging.get(),t);
    D3D11_MAPPED_SUBRESOURCE m{};check_hresult(c->Map(staging.get(),0,D3D11_MAP_READ,0,&m));
    std::vector<uint8_t> result(static_cast<size_t>(td.Width)*td.Height*bytes);
    for(UINT y=0;y<td.Height;y++)std::memcpy(result.data()+static_cast<size_t>(y)*td.Width*bytes,
        static_cast<const uint8_t*>(m.pData)+static_cast<size_t>(y)*m.RowPitch,static_cast<size_t>(td.Width)*bytes);
    c->Unmap(staging.get(),0);return result;
}
struct Harness {
    com_ptr<ID3D11Device> device;com_ptr<ID3D11DeviceContext> context;
    com_ptr<ID3D11Texture2D> original,output,field;
    com_ptr<ID3D11Texture3D> lut;
    com_ptr<ID3D11ShaderResourceView> lutView;
    bool useLut=false;
    com_ptr<ID3D11RenderTargetView> target;com_ptr<ID3D11ShaderResourceView> fieldView;
    com_ptr<ID3D11SamplerState> sampler;
    com_ptr<ID3D11Buffer> grade,point,scene;
    NightVisionStage stage;
    std::vector<uint8_t> pixels;
    int width,height;D3D11_VIEWPORT viewport;
    std::array<float,16> profile{1,.62f,1.1f,.72f,.22f,1.8f,.70f,.95f,.46f,1,.49f,.85f,.4f,.8f,.045f,0};
    double now=0;uint64_t version=1,epoch=0;
    Harness(int w,int h):width(w),height(h),viewport{0,16.f,static_cast<float>(w),static_cast<float>(h-32),0,1} {
        D3D_FEATURE_LEVEL level{};
        check_hresult(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,0,nullptr,0,D3D11_SDK_VERSION,device.put(),&level,context.put()));
        pixels.resize(static_cast<size_t>(w)*h*4,255);
        // White material panel, textured background, and a diagonal colored actor.
        // These are input pixels, not semantic target detection tests (covered in Flash).
        for(int y=16;y<h-16;y++)for(int x=0;x<w;x++) {
            auto at=(static_cast<size_t>(y)*w+x)*4;
            bool diagonal=std::abs(x-w/2-(y-h/2)/2)<w/32;
            uint8_t gray=x<w/4?220:static_cast<uint8_t>(30+((x/12+y/12)%2)*12);
            pixels[at]=diagonal?60:gray;pixels[at+1]=diagonal?130:gray;pixels[at+2]=diagonal?230:gray;
        }
        D3D11_TEXTURE2D_DESC t{};t.Width=w;t.Height=h;t.MipLevels=1;t.ArraySize=1;t.SampleDesc.Count=1;
        t.Format=DXGI_FORMAT_B8G8R8A8_UNORM;t.Usage=D3D11_USAGE_DEFAULT;t.BindFlags=D3D11_BIND_RENDER_TARGET|D3D11_BIND_SHADER_RESOURCE;
        D3D11_SUBRESOURCE_DATA data{pixels.data(),static_cast<UINT>(w*4),0};
        check_hresult(device->CreateTexture2D(&t,&data,original.put()));check_hresult(device->CreateTexture2D(&t,nullptr,output.put()));
        check_hresult(device->CreateRenderTargetView(output.get(),nullptr,target.put()));
        t.Width=16;t.Height=9;t.Format=DXGI_FORMAT_R32G32B32A32_FLOAT;t.BindFlags=D3D11_BIND_SHADER_RESOURCE;
        check_hresult(device->CreateTexture2D(&t,nullptr,field.put()));check_hresult(device->CreateShaderResourceView(field.get(),nullptr,fieldView.put()));
        const float g[]{1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};grade=Buffer(device.get(),g,64);
        const float p[]{0,16.f,static_cast<float>(w),static_cast<float>(h-32),0,0,1,0,1,1,1,0,1,1,1,0};point=Buffer(device.get(),p,64);
        const float s[8]{};scene=Buffer(device.get(),s,32);
        D3D11_SAMPLER_DESC sd{};sd.Filter=D3D11_FILTER_MIN_MAG_MIP_LINEAR;sd.AddressU=sd.AddressV=sd.AddressW=D3D11_TEXTURE_ADDRESS_CLAMP;sd.MaxLOD=0;
        check_hresult(device->CreateSamplerState(&sd,sampler.put()));
        D3D11_RASTERIZER_DESC rd{};rd.FillMode=D3D11_FILL_SOLID;rd.CullMode=D3D11_CULL_NONE;rd.DepthClipEnable=TRUE;
        com_ptr<ID3D11RasterizerState> raster;check_hresult(device->CreateRasterizerState(&rd,raster.put()));context->RSSetState(raster.get());
        context->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        Light(0);
    }
    void Light(float strength) {
        std::array<float,16*9*4> values{};
        for(size_t n=0;n<values.size();n+=4){values[n]=values[n+1]=values[n+2]=strength;values[n+3]=strength;}
        context->UpdateSubresource(field.get(),0,nullptr,values.data(),16*16,0);
    }
    void Upload() {context->UpdateSubresource(original.get(),0,nullptr,pixels.data(),static_cast<UINT>(width*4),0);}
    void GreenLut() {
        std::vector<uint8_t> bytes(32*32*32*4);
        for(int b=0;b<32;b++)for(int g=0;g<32;g++)for(int r=0;r<32;r++) {
            size_t at=static_cast<size_t>((b*32+g)*32+r)*4;
            bytes[at]=static_cast<uint8_t>(std::round(r/31.f*255*.15f));
            bytes[at+1]=static_cast<uint8_t>(std::round(g/31.f*255));
            bytes[at+2]=static_cast<uint8_t>(std::round(b/31.f*255*.15f));bytes[at+3]=255;
        }
        D3D11_TEXTURE3D_DESC t{};t.Width=t.Height=t.Depth=32;t.MipLevels=1;
        t.Format=DXGI_FORMAT_R8G8B8A8_UNORM;t.Usage=D3D11_USAGE_DEFAULT;t.BindFlags=D3D11_BIND_SHADER_RESOURCE;
        D3D11_SUBRESOURCE_DATA data{bytes.data(),32*4,32*32*4};
        check_hresult(device->CreateTexture3D(&t,&data,lut.put()));check_hresult(device->CreateShaderResourceView(lut.get(),nullptr,lutView.put()));useLut=true;
    }
    // Bake the replay matrix into the same 32-cube RGBA8 LUT layout as Host.
    // Full-camera fixtures exercise quantized trilinear sampling, not just the
    // diagnostic matrix branch. This adds no runtime code or readback.
    void MatrixLut(const std::array<float,16>& matrix) {
        std::vector<uint8_t> bytes(32*32*32*4);
        for(int b=0;b<32;b++)for(int g=0;g<32;g++)for(int r=0;r<32;r++) {
            size_t at=static_cast<size_t>((b*32+g)*32+r)*4;
            for(int channel=0;channel<3;channel++) {
                size_t row=static_cast<size_t>(channel)*4;
                float value=matrix[row]*r/31.f+matrix[row+1]*g/31.f+matrix[row+2]*b/31.f+matrix[row+3]+matrix[12+channel];
                value=std::pow(std::clamp(value,0.f,1.f),1.f/std::max(matrix[15],.001f));
                bytes[at+channel]=static_cast<uint8_t>(std::round(value*255));
            }
            bytes[at+3]=255;
        }
        RawLut(bytes);
    }
    // Replay exact managed baker output, including optional nonlinear tone curves.
    // Keep the diagnostic tool from becoming a second authored grading implementation.
    void RawLut(const std::vector<uint8_t>& bytes) {
        if(bytes.size()!=32*32*32*4)throw std::runtime_error("32-cube RGBA LUT required");
        D3D11_TEXTURE3D_DESC t{};t.Width=t.Height=t.Depth=32;t.MipLevels=1;
        t.Format=DXGI_FORMAT_R8G8B8A8_UNORM;t.Usage=D3D11_USAGE_DEFAULT;t.BindFlags=D3D11_BIND_SHADER_RESOURCE;
        D3D11_SUBRESOURCE_DATA data{bytes.data(),32*4,32*32*4};
        check_hresult(device->CreateTexture3D(&t,&data,lut.put()));check_hresult(device->CreateShaderResourceView(lut.get(),nullptr,lutView.put()));useLut=true;
    }
    void Frame(const NightVisionUnitInput* units=nullptr) {
        context->OMSetRenderTargets(0,nullptr,nullptr);context->CopyResource(output.get(),original.get());
        auto g=grade.get(),p=point.get(),s=scene.get();context->PSSetConstantBuffers(0,1,&g);context->PSSetConstantBuffers(4,1,&p);context->PSSetConstantBuffers(6,1,&s);
        auto fieldResource=fieldView.get();context->PSSetShaderResources(3,1,&fieldResource);auto samp=sampler.get();context->PSSetSamplers(3,1,&samp);
        auto ls=lutView.get();context->PSSetShaderResources(1,1,&ls);context->PSSetSamplers(1,1,&samp);
        now+=1000.0/30;
        stage.Apply(device.get(),context.get(),output.get(),target.get(),viewport,profile.data(),version,epoch,now,useLut,units);
    }
    float Gain() {auto data=Read(device.get(),context.get(),stage.GainForDiagnostics());float value;std::memcpy(&value,data.data(),4);return value;}
};
double RegionMean(const std::vector<uint8_t>& data,int width,int x,int y,int w,int h) {
    double sum=0;
    for(int row=y;row<y+h;row++)for(int col=x;col<x+w;col++)sum+=data[static_cast<size_t>(row)*width+col];
    return sum/(w*h*255.);
}
void StampNativeFrameTag(std::vector<uint8_t>& bgra,int width,int height,const D3D11_VIEWPORT& stage,int epoch,int frame) {
    uint32_t e=static_cast<uint32_t>(epoch)&0xFFFFu;
    uint32_t f=static_cast<uint32_t>(frame)&0xFFFFFFu;
    uint32_t f0=f&0xFFu,f1=(f>>8)&0xFFu,f2=(f>>16)&0xFFu;
    uint32_t e0=e&0xFFu,e1=(e>>8)&0xFFu;
    uint32_t check=(f0+f1+f2+e0+e1+167u)&0xFFu;
    uint32_t cells[4]{
        0x13579Bu,
        (f0<<16)|(f1<<8)|f2,
        (e0<<16)|(e1<<8)|check,
        ((255u-f0)<<16)|((255u-f1)<<8)|(255u-f2)
    };
    float scaleX=stage.Width/1024.0f;
    float scaleY=stage.Height/576.0f;
    for(int c=0;c<4;c++) {
        int x0=static_cast<int>(std::floor(stage.TopLeftX+c*16.0f*scaleX));
        int x1=static_cast<int>(std::ceil(stage.TopLeftX+(c*16.0f+16.0f)*scaleX));
        int y0=static_cast<int>(std::floor(stage.TopLeftY+560.0f*scaleY));
        int y1=static_cast<int>(std::ceil(stage.TopLeftY+576.0f*scaleY));
        uint8_t r=static_cast<uint8_t>((cells[c]>>16)&0xFFu);
        uint8_t g=static_cast<uint8_t>((cells[c]>>8)&0xFFu);
        uint8_t b=static_cast<uint8_t>(cells[c]&0xFFu);
        for(int y=std::max(0,y0);y<std::min(height,y1);y++) {
            for(int x=std::max(0,x0);x<std::min(width,x1);x++) {
                size_t at=(static_cast<size_t>(y)*width+x)*4;
                bgra[at]=b;bgra[at+1]=g;bgra[at+2]=r;bgra[at+3]=255;
            }
        }
    }
}void CompositorReliabilityTests() {
    Harness h(512,320);
    auto* dev=h.device.get();
    auto* ctx=h.context.get();

    // 0. D08: Optional D3D11 Debug Layer check (explicitly reports skipped when SDK layer 0x887A002D is absent).
    {
        com_ptr<ID3D11Device> dbgDev;
        com_ptr<ID3D11DeviceContext> dbgCtx;
        D3D_FEATURE_LEVEL dbgLevel{};
        HRESULT dbgHr=D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,D3D11_CREATE_DEVICE_DEBUG,
            nullptr,0,D3D11_SDK_VERSION,dbgDev.put(),&dbgLevel,dbgCtx.put());
        if(dbgHr==static_cast<HRESULT>(0x887A002D)) {
            std::printf("D3D11 Debug Layer: skipped (DXGI_ERROR_SDK_COMPONENT_MISSING 0x887A002D; RTV/SRV unbind verified via pixel-delta check)\n");
        } else {
            Check(SUCCEEDED(dbgHr),"D3D11 Debug Layer device creation");
            std::printf("D3D11 Debug Layer: active (hr=0x%08lx)\n",static_cast<unsigned long>(dbgHr));
        }
    }

    // 1. D01: CasSourceStage & FeedbackHistory GPU fault injection via check_hresult(E_OUTOFMEMORY) -> std::bad_alloc, graceful degradation, failure latching, resolution-change recovery, and reset recovery.
    {
        bool badAllocFromCheckHresult=false;
        try { check_hresult(E_OUTOFMEMORY); }
        catch(std::bad_alloc const&) { badAllocFromCheckHresult=true; }
        Check(badAllocFromCheckHresult,"check_hresult(E_OUTOFMEMORY) converts to std::bad_alloc on locked SDK");

        com_ptr<ID3D11VertexShader> quadVs;
        check_hresult(dev->CreateVertexShader(CompositorShaders::VS.data,CompositorShaders::VS.size,nullptr,quadVs.put()));
        com_ptr<ID3D11ShaderResourceView> origSrv;
        check_hresult(dev->CreateShaderResourceView(h.original.get(),nullptr,origSrv.put()));
        D3D11_VIEWPORT outVp{0,0,512,320,0,1};

        D3D11_TEXTURE2D_DESC altDesc{};
        altDesc.Width=256;altDesc.Height=160;altDesc.MipLevels=1;altDesc.ArraySize=1;altDesc.SampleDesc.Count=1;
        altDesc.Format=DXGI_FORMAT_B8G8R8A8_UNORM;altDesc.Usage=D3D11_USAGE_DEFAULT;
        altDesc.BindFlags=D3D11_BIND_RENDER_TARGET|D3D11_BIND_SHADER_RESOURCE;
        com_ptr<ID3D11Texture2D> altBack;
        com_ptr<ID3D11RenderTargetView> altTarget;
        check_hresult(dev->CreateTexture2D(&altDesc,nullptr,altBack.put()));
        check_hresult(dev->CreateRenderTargetView(altBack.get(),nullptr,altTarget.put()));
        D3D11_VIEWPORT altVp{0,0,256,160,0,1};

        CasSourceStage cas;
        ProbeCasStageStats casStats{};
        auto* appliedSrv=cas.Apply(dev,ctx,quadVs.get(),origSrv.get(),384,240,true,true,0.5f,casStats);
        Check(appliedSrv!=origSrv.get() && casStats.appliedStage==1 && casStats.draws==1,"CAS stage normal GPU pass succeeds");

        cas.Reset(casStats,true);
        casStats={};
        cas.InjectAllocationFaultForTests(1); // E_OUTOFMEMORY -> std::bad_alloc via winrt::check_hresult
        auto* fallbackSrv=cas.Apply(dev,ctx,quadVs.get(),origSrv.get(),384,240,true,true,0.5f,casStats);
        Check(dev->GetDeviceRemovedReason()==S_OK,"CAS E_OUTOFMEMORY fault with healthy device does not remove device");
        Check(fallbackSrv==origSrv.get() && casStats.appliedStage==0 && casStats.draws==0 && casStats.textureBytes==0,
            "CAS E_OUTOFMEMORY (std::bad_alloc) degrades gracefully to original SRV with clean state");
        auto* latchedSrv=cas.Apply(dev,ctx,quadVs.get(),origSrv.get(),384,240,true,true,0.5f,casStats);
        Check(latchedSrv==origSrv.get() && casStats.appliedStage==0 && casStats.draws==0,
            "CAS allocation fault latches failed resolution instead of busy-retrying every frame");
        auto* resizedCasSrv=cas.Apply(dev,ctx,quadVs.get(),origSrv.get(),256,160,true,true,0.5f,casStats);
        Check(resizedCasSrv!=origSrv.get() && casStats.appliedStage==1 && casStats.draws==1 && casStats.textureBytes==256ull*160*4,
            "CAS stage recovers automatically when resolution changes away from latched size");

        cas.InjectAllocationFaultForTests(1);
        casStats={};
        cas.Apply(dev,ctx,quadVs.get(),origSrv.get(),384,240,true,true,0.5f,casStats);
        cas.Apply(dev,ctx,quadVs.get(),origSrv.get(),384,240,false,true,0.5f,casStats);
        auto* recoveredSrv=cas.Apply(dev,ctx,quadVs.get(),origSrv.get(),384,240,true,true,0.5f,casStats);
        Check(recoveredSrv!=origSrv.get() && casStats.appliedStage==1 && casStats.draws==1 && casStats.textureBytes==384ull*240*4,
            "CAS stage recovers cleanly after disable/enable reset");

        FeedbackHistory feedback;
        ProbePostprocessStats ppStats{};
        feedback.InjectAllocationFaultForTests(1); // E_OUTOFMEMORY -> std::bad_alloc via winrt::check_hresult
        feedback.Apply(dev,ctx,h.output.get(),h.target.get(),outVp,true,true,100.0,100.0,1,ppStats);
        Check(ppStats.historyValid==0 && ppStats.passes==0 && ppStats.historyBytes==0,
            "FeedbackHistory E_OUTOFMEMORY (std::bad_alloc) degrades gracefully with zero leaked bytes");
        feedback.Apply(dev,ctx,h.output.get(),h.target.get(),outVp,true,true,133.0,133.0,1,ppStats);
        Check(ppStats.historyValid==0 && ppStats.passes==0,
            "FeedbackHistory allocation fault latches failed resolution");
        feedback.Apply(dev,ctx,altBack.get(),altTarget.get(),altVp,true,true,150.0,150.0,1,ppStats);
        feedback.Apply(dev,ctx,altBack.get(),altTarget.get(),altVp,true,true,183.0,183.0,1,ppStats);
        Check(ppStats.historyValid==1 && ppStats.passes==1 && ppStats.historyBytes==256ull*160*8,
            "FeedbackHistory recovers automatically when resolution changes away from latched size");

        ppStats={};
        feedback.InjectAllocationFaultForTests(1);
        feedback.Apply(dev,ctx,h.output.get(),h.target.get(),outVp,true,true,200.0,200.0,1,ppStats);
        feedback.Apply(dev,ctx,h.output.get(),h.target.get(),outVp,false,true,216.0,216.0,1,ppStats);
        feedback.Apply(dev,ctx,h.output.get(),h.target.get(),outVp,true,true,233.0,233.0,1,ppStats);
        feedback.Apply(dev,ctx,h.output.get(),h.target.get(),outVp,true,true,266.0,266.0,1,ppStats);
        Check(ppStats.historyValid==1 && ppStats.passes==1 && ppStats.historyBytes==512ull*320*8,
            "FeedbackHistory recovers cleanly after disable/enable reset");

        NightVisionStage nvOom;
        const float* nvSettings=h.profile.data();
        float nvOff[16]{};
        nvOom.InjectAllocationFaultForTests(1); // E_OUTOFMEMORY -> std::bad_alloc via StageAllocationGuard
        nvOom.Apply(dev,ctx,h.output.get(),h.target.get(),outVp,nvSettings,1,1,100.0,false);
        Check(nvOom.TextureBytes()==0 && nvOom.GainForDiagnostics()==nullptr,
            "NightVisionStage E_OUTOFMEMORY (std::bad_alloc) degrades gracefully with zero leaked bytes");
        nvOom.Apply(dev,ctx,h.output.get(),h.target.get(),outVp,nvSettings,1,1,133.0,false);
        Check(nvOom.TextureBytes()==0,
            "NightVisionStage allocation fault latches failed resolution");
        nvOom.Apply(dev,ctx,altBack.get(),altTarget.get(),altVp,nvSettings,1,1,166.0,false);
        Check(nvOom.TextureBytes()>0 && nvOom.GainForDiagnostics()!=nullptr,
            "NightVisionStage recovers automatically when resolution changes away from latched size");
        nvOom.InjectAllocationFaultForTests(1);
        nvOom.Apply(dev,ctx,h.output.get(),h.target.get(),outVp,nvSettings,2,1,200.0,false);
        Check(nvOom.TextureBytes()==0,
            "NightVisionStage latches on subsequent resolution allocation fault");
        nvOom.Apply(dev,ctx,h.output.get(),h.target.get(),outVp,nvOff,3,1,216.0,false);
        nvOom.Apply(dev,ctx,h.output.get(),h.target.get(),outVp,nvSettings,4,1,233.0,false);
        Check(nvOom.TextureBytes()>0 && nvOom.GainForDiagnostics()!=nullptr,
            "NightVisionStage recovers cleanly after disable/enable reset");
    }

    // 2. D07: 6-field D3D11_BOX subresource copy verification.
    {
        D3D11_TEXTURE2D_DESC td{};
        td.Width=64;td.Height=64;td.MipLevels=1;td.ArraySize=1;td.SampleDesc.Count=1;
        td.Format=DXGI_FORMAT_B8G8R8A8_UNORM;td.Usage=D3D11_USAGE_DEFAULT;td.BindFlags=D3D11_BIND_SHADER_RESOURCE;
        std::vector<uint8_t> srcPixels(64*64*4,0);
        for(int y=0;y<64;y++)for(int x=0;x<64;x++) {
            size_t at=(static_cast<size_t>(y)*64+x)*4;
            srcPixels[at]=static_cast<uint8_t>((x*7+y*3)&0xFF);
            srcPixels[at+1]=static_cast<uint8_t>((x*11+y*5)&0xFF);
            srcPixels[at+2]=static_cast<uint8_t>((x*13+y*17)&0xFF);
            srcPixels[at+3]=255;
        }
        D3D11_SUBRESOURCE_DATA init{srcPixels.data(),64*4,0};
        com_ptr<ID3D11Texture2D> srcTex,stageTex;
        check_hresult(dev->CreateTexture2D(&td,&init,srcTex.put()));
        td.Width=32;td.Height=24;td.Usage=D3D11_USAGE_STAGING;td.BindFlags=0;td.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
        check_hresult(dev->CreateTexture2D(&td,nullptr,stageTex.put()));
        D3D11_BOX box{8u,6u,0u,40u,30u,1u};
        ctx->CopySubresourceRegion(stageTex.get(),0,0,0,0,srcTex.get(),0,&box);
        D3D11_MAPPED_SUBRESOURCE mapped{};
        check_hresult(ctx->Map(stageTex.get(),0,D3D11_MAP_READ,0,&mapped));
        int maxErr=0;
        for(int y=0;y<24;y++)for(int x=0;x<32;x++) {
            const uint8_t* got=static_cast<const uint8_t*>(mapped.pData)+y*mapped.RowPitch+x*4;
            const uint8_t* exp=srcPixels.data()+((y+6)*64+(x+8))*4;
            for(int c=0;c<3;c++)maxErr=std::max(maxErr,std::abs(int(got[c])-int(exp[c])));
        }
        ctx->Unmap(stageTex.get(),0);
        Check(maxErr==0,"D07 6-field D3D11_BOX copies exact subresource region with zero RGB error");
    }

    // 3. D06 & D05: FrameSyncParameters + TagPS + BVS/BPS on hardware GPU across 24-bit boundaries, large epochs, odd viewports, and clipped client geometry.
    {
        com_ptr<ID3D11VertexShader> vs,bvs;
        com_ptr<ID3D11PixelShader> tagPs,bps;
        check_hresult(dev->CreateVertexShader(CompositorShaders::VS.data,CompositorShaders::VS.size,nullptr,vs.put()));
        check_hresult(dev->CreateVertexShader(CompositorShaders::BVS.data,CompositorShaders::BVS.size,nullptr,bvs.put()));
        check_hresult(dev->CreatePixelShader(CompositorShaders::TagPS.data,CompositorShaders::TagPS.size,nullptr,tagPs.put()));
        check_hresult(dev->CreatePixelShader(CompositorShaders::BPS.data,CompositorShaders::BPS.size,nullptr,bps.put()));

        D3D11_TEXTURE2D_DESC tagDesc{};
        tagDesc.Width=1;tagDesc.Height=1;tagDesc.MipLevels=1;tagDesc.ArraySize=1;tagDesc.SampleDesc.Count=1;
        tagDesc.Format=DXGI_FORMAT_R32G32B32A32_UINT;tagDesc.Usage=D3D11_USAGE_DEFAULT;tagDesc.BindFlags=D3D11_BIND_RENDER_TARGET;
        com_ptr<ID3D11Texture2D> tagTex,tagStage;
        com_ptr<ID3D11RenderTargetView> tagRtv;
        check_hresult(dev->CreateTexture2D(&tagDesc,nullptr,tagTex.put()));
        check_hresult(dev->CreateRenderTargetView(tagTex.get(),nullptr,tagRtv.put()));
        tagDesc.Usage=D3D11_USAGE_STAGING;tagDesc.BindFlags=0;tagDesc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
        check_hresult(dev->CreateTexture2D(&tagDesc,nullptr,tagStage.put()));

        // Prepare cbuffer b1 (BulletParams), b2 (BulletStyles: 512 floats), b3 (BulletItems: 8192 floats)
        const float bulletParams[8]{64.f,64.f,0.f,1.f, 0.f,0.f,1.f,1.f};
        auto bParamBuf=Buffer(dev,bulletParams,32);
        std::vector<float> styleData(512,0.f);
        styleData[0]=-256.f;styleData[1]=-256.f;styleData[2]=256.f;styleData[3]=-256.f;styleData[4]=0.f;styleData[5]=256.f;
        styleData[6]=1.f;styleData[7]=0.25f;styleData[8]=0.1f; // bright orange-red fill
        auto styleBuf=Buffer(dev,styleData.data(),static_cast<UINT>(styleData.size()*sizeof(float)));
        std::vector<float> itemData(8192,0.f);
        itemData[0]=0.f;itemData[1]=512.f;itemData[2]=288.f;itemData[3]=0.f; // style 0 at stage center (512,288)
        itemData[4]=100.f;itemData[5]=100.f;itemData[6]=100.f;itemData[7]=0.f; // scale 100%, alpha 100%
        auto itemBuf=Buffer(dev,itemData.data(),static_cast<UINT>(itemData.size()*sizeof(float)));

        FrameSyncParameters syncParams;
        syncParams.Prepare(dev);

        auto runGpuTagAndBullet=[&](int srcW,int srcH,int offX,int offY,int fullW,int fullH,
            int tagEpoch,int tagFrame,int wantOrdEpoch,int wantOrdFrame,int wantChainEpoch,int wantChainFrame,
            uint32_t& outValid,uint32_t& outEpoch,uint32_t& outFrame,bool& outBulletDrawn) {
            D3D11_VIEWPORT srcStage=FrameSyncParameters::ResolveSourceStageViewport(srcW,srcH,offX,offY,fullW,fullH);
            std::vector<uint8_t> srcBgra(static_cast<size_t>(srcW)*srcH*4,20);
            StampNativeFrameTag(srcBgra,srcW,srcH,srcStage,tagEpoch,tagFrame);

            D3D11_TEXTURE2D_DESC sd{};
            sd.Width=static_cast<UINT>(srcW);sd.Height=static_cast<UINT>(srcH);sd.MipLevels=1;sd.ArraySize=1;sd.SampleDesc.Count=1;
            sd.Format=DXGI_FORMAT_B8G8R8A8_UNORM;sd.Usage=D3D11_USAGE_DEFAULT;sd.BindFlags=D3D11_BIND_SHADER_RESOURCE;
            D3D11_SUBRESOURCE_DATA sdInit{srcBgra.data(),static_cast<UINT>(srcW*4),0};
            com_ptr<ID3D11Texture2D> srcTex;
            com_ptr<ID3D11ShaderResourceView> srcSrv;
            check_hresult(dev->CreateTexture2D(&sd,&sdInit,srcTex.put()));
            check_hresult(dev->CreateShaderResourceView(srcTex.get(),nullptr,srcSrv.put()));

            D3D11_VIEWPORT contentVp{0,0,64,64,0,1};
            const int identity[4]{wantOrdEpoch,wantOrdFrame,wantChainEpoch,wantChainFrame};
            syncParams.UpdateParams(ctx,identity,srcW,srcH,contentVp,true,true,offX,offY,fullW,fullH);

            // Run TagPS on 1x1 uint4 target (TagC at PS b0)
            const float tagConsts[4]{static_cast<float>(srcW),static_cast<float>(srcH),0.f,0.f};
            auto tagCBuf=Buffer(dev,tagConsts,16);
            auto* tagCPtr=tagCBuf.get();
            ctx->PSSetConstantBuffers(0,1,&tagCPtr);
            D3D11_VIEWPORT vp1{0,0,1,1,0,1};
            ctx->RSSetViewports(1,&vp1);
            auto* trtv=tagRtv.get();
            ctx->OMSetRenderTargets(1,&trtv,nullptr);
            auto* ssrv=srcSrv.get();
            ctx->PSSetShaderResources(0,1,&ssrv);
            ctx->VSSetShader(vs.get(),nullptr,0);
            ctx->PSSetShader(tagPs.get(),nullptr,0);
            ctx->Draw(3,0);
            ID3D11ShaderResourceView* nullSrv=nullptr;
            ctx->PSSetShaderResources(0,1,&nullSrv);
            ctx->OMSetRenderTargets(0,nullptr,nullptr);
            ctx->CopyResource(tagStage.get(),tagTex.get());
            D3D11_MAPPED_SUBRESOURCE m{};
            check_hresult(ctx->Map(tagStage.get(),0,D3D11_MAP_READ,0,&m));
            const uint32_t* words=static_cast<const uint32_t*>(m.pData);
            outEpoch=words[0];outFrame=words[1];outValid=words[2];
            ctx->Unmap(tagStage.get(),0);

            // Run BVS + BPS on 64x64 target to verify whether bullet is drawn or culled by GPU shader
            D3D11_TEXTURE2D_DESC bd{};
            bd.Width=64;bd.Height=64;bd.MipLevels=1;bd.ArraySize=1;bd.SampleDesc.Count=1;
            bd.Format=DXGI_FORMAT_B8G8R8A8_UNORM;bd.Usage=D3D11_USAGE_DEFAULT;bd.BindFlags=D3D11_BIND_RENDER_TARGET;
            com_ptr<ID3D11Texture2D> bTex;
            com_ptr<ID3D11RenderTargetView> bRtv;
            check_hresult(dev->CreateTexture2D(&bd,nullptr,bTex.put()));
            check_hresult(dev->CreateRenderTargetView(bTex.get(),nullptr,bRtv.put()));
            const float clearZero[4]{0,0,0,0};
            ctx->ClearRenderTargetView(bRtv.get(),clearZero);
            ctx->RSSetViewports(1,&contentVp);
            auto* brtvPtr=bRtv.get();
            ctx->OMSetRenderTargets(1,&brtvPtr,nullptr);
            auto* gPtr=h.grade.get();
            auto* pPtr=h.point.get();
            auto* sPtr=h.scene.get();
            ctx->PSSetConstantBuffers(0,1,&gPtr);
            ctx->PSSetConstantBuffers(4,1,&pPtr);
            ctx->PSSetConstantBuffers(6,1,&sPtr);
            ID3D11Buffer* vsCbs[3]{bParamBuf.get(),styleBuf.get(),itemBuf.get()};
            ctx->VSSetConstantBuffers(1,3,vsCbs);
            ctx->PSSetConstantBuffers(1,2,vsCbs);
            ctx->VSSetShaderResources(4,1,&ssrv);
            ctx->VSSetShader(bvs.get(),nullptr,0);
            ctx->PSSetShader(bps.get(),nullptr,0);
            ctx->Draw(6,0);
            ctx->VSSetShaderResources(4,1,&nullSrv);
            ctx->OMSetRenderTargets(0,nullptr,nullptr);
            auto bPixels=Read(dev,ctx,bTex.get());
            outBulletDrawn=false;
            for(size_t i=0;i<bPixels.size();i+=4)if(bPixels[i+2]>32){outBulletDrawn=true;break;}
        };

        uint32_t valid=0,decEpoch=0,decFrame=0;
        bool drawn=false;

        // D06: 24-bit float boundary (16777215, 16777216, 16777217)
        runGpuTagAndBullet(1024,576,0,0,1024,576, 1,16777215, 1,16777215, -1,-1, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && decEpoch==1 && decFrame==16777215 && drawn,"D06 frame=16777215 exact GPU match draws bullet");
        runGpuTagAndBullet(1024,576,0,0,1024,576, 1,16777216, 1,16777216, -1,-1, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && decEpoch==1 && decFrame==0 && drawn,"D06 frame=16777216 modulo wrap exact GPU match draws bullet");
        runGpuTagAndBullet(1024,576,0,0,1024,576, 1,16777216, 1,16777217, -1,-1, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && !drawn,"D06 frame=16777216 vs 16777217 no longer aliases in float32 cbuffer");
        runGpuTagAndBullet(1024,576,0,0,1024,576, 1,16777217, 1,16777217, -1,-1, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && decEpoch==1 && decFrame==1 && drawn,"D06 frame=16777217 exact GPU match draws bullet");

        // D06: Large epoch (>65535) and large frame (>16777216)
        runGpuTagAndBullet(1024,576,0,0,1024,576, 70000,25000000, 70000,25000000, -1,-1, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && decEpoch==(70000u&0xFFFFu) && decFrame==(25000000u&0xFFFFFFu) && drawn,
            "D06 identity-large-epoch (70000, 25000000) matches on GPU");
        runGpuTagAndBullet(1024,576,0,0,1024,576, 70000,25000000, 70001,25000000, -1,-1, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && !drawn,"D06 identity-large-epoch rejects +1 epoch mismatch on GPU");

        // D06: Chain raw mismatch at 2^24 and full-cycle alias rejection on GPU
        runGpuTagAndBullet(1024,576,0,0,1024,576, 90000,16777216, 90000,16777216, 90000,16777216, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && drawn,"D06 chain identity matches exact 2^24 value on GPU");
        runGpuTagAndBullet(1024,576,0,0,1024,576, 90000,16777216, 90000,16777216, 90000,16777217, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && !drawn,"D06 chain identity rejects raw +1 mismatch at 2^24 on GPU");
        runGpuTagAndBullet(1024,576,0,0,1024,576, 1,5, 1,5, 1,5+16777216, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && !drawn,"D06 chain identity rejects full-cycle 2^24 alias on CPU before float cast");

        // D06: Odd viewport dimensions (1365x768 and 1024x577)
        runGpuTagAndBullet(1365,768,0,0,1365,768, 42,123456, 42,123456, -1,-1, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && decEpoch==42 && decFrame==123456 && drawn,"D06 odd viewport 1365x768 decodes tag and draws bullet");
        runGpuTagAndBullet(1024,577,0,0,1024,577, 42,654321, 42,654321, -1,-1, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && decEpoch==42 && decFrame==654321 && drawn,"D06 odd viewport 1024x577 decodes tag and draws bullet");

        // D05: Clipped Flash client (1024x600 full client with 1px top-left border clip -> 1023x599 cropped texture)
        runGpuTagAndBullet(1023,599,1,1,1024,600, 99,777777, 99,777777, -1,-1, valid,decEpoch,decFrame,drawn);
        Check(valid==1 && decEpoch==99 && decFrame==777777 && drawn,
            "D05 clipped client (1023x599 from 1024x600 at offset 1,1) preserves stage alignment and decodes tag on GPU");

        // F5: Vertex-stage ResolvePointCamera exact match, same-epoch nearest fallback, epoch mismatch, and invalid tag fallback
        com_ptr<ID3D11PixelShader> worldPs;
        check_hresult(dev->CreatePixelShader(CompositorShaders::PS.data,CompositorShaders::PS.size,nullptr,worldPs.put()));
        D3D11_TEXTURE2D_DESC sfDesc{};
        sfDesc.Width=2;sfDesc.Height=1;sfDesc.MipLevels=1;sfDesc.ArraySize=1;sfDesc.SampleDesc.Count=1;
        sfDesc.Format=DXGI_FORMAT_R32G32B32A32_FLOAT;sfDesc.Usage=D3D11_USAGE_DEFAULT;sfDesc.BindFlags=D3D11_BIND_SHADER_RESOURCE;
        const float sfPixels[8]{4.f,0.f,0.f,4.f, 0.f,0.f,4.f,4.f}; // left=RED, right=BLUE
        D3D11_SUBRESOURCE_DATA sfInit{sfPixels,32,0};
        com_ptr<ID3D11Texture2D> sfTex;
        com_ptr<ID3D11ShaderResourceView> sfSrv;
        check_hresult(dev->CreateTexture2D(&sfDesc,&sfInit,sfTex.put()));
        check_hresult(dev->CreateShaderResourceView(sfTex.get(),nullptr,sfSrv.put()));
        const FrameCameraHistoryEntry camEntries[2]{
            {7,500,7,500, 256.f,0.f,1.f},  // maps stage center x=512 -> world.x=256 (RED)
            {7,510,7,510, -256.f,0.f,1.f}  // maps stage center x=512 -> world.x=768 (BLUE)
        };
        syncParams.SetCameraHistory(camEntries,2);
        auto runWorldSceneCam=[&](bool stampTag,int tagEpoch,int tagFrame,uint8_t& outR,uint8_t& outB) {
            D3D11_VIEWPORT srcStage=FrameSyncParameters::ResolveSourceStageViewport(1024,576,0,0,1024,576);
            std::vector<uint8_t> srcBgra(1024*576*4,180);
            if(stampTag)StampNativeFrameTag(srcBgra,1024,576,srcStage,tagEpoch,tagFrame);
            D3D11_TEXTURE2D_DESC sd{};
            sd.Width=1024;sd.Height=576;sd.MipLevels=1;sd.ArraySize=1;sd.SampleDesc.Count=1;
            sd.Format=DXGI_FORMAT_B8G8R8A8_UNORM;sd.Usage=D3D11_USAGE_DEFAULT;sd.BindFlags=D3D11_BIND_SHADER_RESOURCE;
            D3D11_SUBRESOURCE_DATA sdInit{srcBgra.data(),1024*4,0};
            com_ptr<ID3D11Texture2D> srcTex;com_ptr<ID3D11ShaderResourceView> srcSrv;
            check_hresult(dev->CreateTexture2D(&sd,&sdInit,srcTex.put()));
            check_hresult(dev->CreateShaderResourceView(srcTex.get(),nullptr,srcSrv.put()));
            D3D11_VIEWPORT vp64{0,0,64,64,0,1};
            const int id[4]{7,510,7,510};
            syncParams.UpdateParams(ctx,id,1024,576,vp64,true,true,0,0,1024,576);
            const float darkGrade[16]{.05f,0,0,0, 0,.05f,0,0, 0,0,.05f,0, 0,0,0,1.f};
            const float sampConsts[8]{1.f/1024.f,1.f/576.f,0.f,0.f, 1.f/64.f,1.f/64.f,0.f,0.f};
            const float atmZero[16]{};
            // Fallback pointCamera.x = -256 (BLUE) when history is not matched
            const float ptConsts[16]{0.f,0.f,64.f,64.f, -256.f,0.f,1.f,0.f, 1.f,0.8f,0.f,0.f, 1.f,1.f,1.f,0.f};
            const float scConsts[8]{0.f,0.f,1.f/1024.f,1.f/576.f, 1.f,0.f,0.f,0.f};
            auto gBuf=Buffer(dev,darkGrade,64),smpBuf=Buffer(dev,sampConsts,32),aBuf=Buffer(dev,atmZero,64);
            auto pBuf=Buffer(dev,ptConsts,64),scBuf=Buffer(dev,scConsts,32);
            D3D11_TEXTURE2D_DESC od{};
            od.Width=64;od.Height=64;od.MipLevels=1;od.ArraySize=1;od.SampleDesc.Count=1;
            od.Format=DXGI_FORMAT_B8G8R8A8_UNORM;od.Usage=D3D11_USAGE_DEFAULT;od.BindFlags=D3D11_BIND_RENDER_TARGET;
            com_ptr<ID3D11Texture2D> oTex;com_ptr<ID3D11RenderTargetView> oRtv;
            check_hresult(dev->CreateTexture2D(&od,nullptr,oTex.put()));
            check_hresult(dev->CreateRenderTargetView(oTex.get(),nullptr,oRtv.put()));
            ctx->RSSetViewports(1,&vp64);
            auto* ortv=oRtv.get();ctx->OMSetRenderTargets(1,&ortv,nullptr);
            auto* gp=gBuf.get();auto* sp=smpBuf.get();auto* ap=aBuf.get();auto* pp=pBuf.get();auto* scp=scBuf.get();
            ctx->PSSetConstantBuffers(0,1,&gp);ctx->PSSetConstantBuffers(1,1,&sp);
            ctx->PSSetConstantBuffers(2,1,&ap);ctx->PSSetConstantBuffers(3,1,&ap);
            ctx->VSSetConstantBuffers(4,1,&pp);ctx->PSSetConstantBuffers(4,1,&pp);
            ctx->VSSetConstantBuffers(6,1,&scp);ctx->PSSetConstantBuffers(6,1,&scp);
            auto* ssrv=srcSrv.get();auto* sfsrv=sfSrv.get();auto* smp=h.sampler.get();
            ctx->PSSetShaderResources(0,1,&ssrv);ctx->PSSetSamplers(0,1,&smp);
            ctx->PSSetShaderResources(6,1,&sfsrv);ctx->PSSetSamplers(3,1,&smp);
            ctx->VSSetShaderResources(9,1,&ssrv);ctx->PSSetShaderResources(9,1,&ssrv);
            ctx->VSSetShader(vs.get(),nullptr,0);ctx->PSSetShader(worldPs.get(),nullptr,0);
            ctx->Draw(3,0);
            ID3D11ShaderResourceView* nullSrv=nullptr;
            ctx->PSSetShaderResources(0,1,&nullSrv);ctx->PSSetShaderResources(6,1,&nullSrv);
            ctx->VSSetShaderResources(9,1,&nullSrv);ctx->PSSetShaderResources(9,1,&nullSrv);
            ctx->OMSetRenderTargets(0,nullptr,nullptr);
            auto px=Read(dev,ctx,oTex.get());
            size_t center=((32*64)+32)*4;
            outB=px[center];outR=px[center+2];
        };
        uint8_t rPx=0,bPx=0;
        runWorldSceneCam(true,7,500,rPx,bPx);
        Check(rPx>bPx+60,"F5 exact (epoch=7, frame=500) camera history match selects historical RED camera in VS");
        runWorldSceneCam(true,7,502,rPx,bPx);
        Check(rPx>bPx+60,"F5 same-epoch nearest frame (502 -> 500 vs 510) selects nearest historical RED camera");
        runWorldSceneCam(true,7,508,rPx,bPx);
        Check(bPx>rPx+60,"F5 same-epoch nearest frame (508 -> 510 vs 500) selects nearest historical BLUE camera");
        runWorldSceneCam(true,8,500,rPx,bPx);
        Check(bPx>rPx+60,"F5 mismatched epoch (epoch=8 vs 7) falls back cleanly to pointCamera");
        runWorldSceneCam(false,7,500,rPx,bPx);
        Check(bPx>rPx+60,"F5 invalid/missing frame tag falls back cleanly to pointCamera");
    }
}
void TextureTests() {
    Harness h(512,320);h.viewport={0,0,512,320,0,1};
    uint32_t seed=12345;
    for(int y=0;y<h.height;y++)for(int x=0;x<h.width;x++) {
        seed=1664525*seed+1013904223;
        uint8_t value;
        if(x<160)value=static_cast<uint8_t>(40+(seed>>24)%100); // irregular, high-contrast gravel
        else if(x<320)value=((x%8<2)||(y%8<2))?185:35; // connected regular mesh
        else value=x<416?35:150; // large structural step
        if(x>=336 && x<395 && std::abs(y-72-(x-336)/2)<2)value=210; // isolated thin diagonal
        size_t at=(static_cast<size_t>(y)*h.width+x)*4;
        h.pixels[at]=h.pixels[at+1]=h.pixels[at+2]=value;
    }
    h.Upload();h.profile[3]=0;h.Frame();
    auto raw=Read(h.device.get(),h.context.get(),h.stage.EdgesForDiagnostics());
    auto rawBytes=h.stage.TextureBytes();
    h.profile[3]=.72f;++h.version;h.Frame();
    auto structure=Read(h.device.get(),h.context.get(),h.stage.EdgesForDiagnostics());
    double gravel=RegionMean(structure,512,16,16,128,270)/RegionMean(raw,512,16,16,128,270);
    double mesh=RegionMean(structure,512,176,16,128,270)/RegionMean(raw,512,176,16,128,270);
    std::printf("Structure detail fixture: boundary=%.4f thin=%.4f\n",RegionMean(structure,512,414,20,4,270),RegionMean(structure,512,340,70,50,35));
    Check(gravel<.12,"dense irregular gravel is suppressed");
    Check(mesh<.20,"connected mesh is suppressed without short-component assumptions");
    int boundaryRows=0;
    for(int y=20;y<290;y++){
        uint8_t peak=0;for(int x=414;x<418;x++)peak=std::max(peak,structure[static_cast<size_t>(y)*512+x]);
        if(peak>=128)++boundaryRows;
    }
    Check(boundaryRows>=265,"large boundary stays above half intensity for every row");
    Check(RegionMean(structure,512,340,70,50,35)>.025,"isolated thin diagonal survives scale filtering");
    Check(RegionMean(structure,512,430,30,50,230)<.002,"flat material does not acquire artificial edges");
    Check(h.stage.TextureBytes()>rawBytes,"adaptive intermediates are accounted for");
    h.profile[3]=0;++h.version;h.Frame();
    Check(h.stage.TextureBytes()==rawBytes,"zero suppression releases adaptive intermediates");
    Check(Read(h.device.get(),h.context.get(),h.stage.EdgesForDiagnostics())==raw,"zero suppression restores exact raw detector");
    for(int y=0;y<h.height;y++)for(int x=0;x<h.width;x++){
        size_t at=(static_cast<size_t>(y)*h.width+x)*4;
        h.pixels[at]=0;h.pixels[at+1]=x<256?0:76;h.pixels[at+2]=x<256?255:0;
    }
    h.Upload();h.profile[3]=.72f;++h.version;h.Frame();
    auto chromatic=Read(h.device.get(),h.context.get(),h.stage.EdgesForDiagnostics());
    Check(RegionMean(chromatic,512,254,20,4,270)>.35,"equal-luminance color boundary is retained");
    h.profile[4]=0.f;++h.version;h.Frame();
    auto noHalo=Read(h.device.get(),h.context.get(),h.output.get());
    h.profile[4]=1.f;++h.version;h.Frame();
    auto withHalo=Read(h.device.get(),h.context.get(),h.output.get());
    int haloDiff=0;
    for(size_t i=0;i<noHalo.size();i+=4)
        for(int c=0;c<3;c++)haloDiff=std::max(haloDiff,std::abs(int(withHalo[i+c])-int(noHalo[i+c])));
    std::printf("Halo contribution max pixel delta=%d\n",haloDiff);
    Check(haloDiff>=8,"halo pass receives non-null edge SRV (RTV unbound before blur pass)");
    std::printf("Texture fixture retained edge energy: gravel=%.3f mesh=%.3f\n",gravel,mesh);
}
double ColorStddev(const std::vector<uint8_t>& data,int width,int x,int y,int w,int h) {
    double sum=0,squares=0;
    for(int row=y;row<y+h;row++)for(int col=x;col<x+w;col++) {
        double value=data[(static_cast<size_t>(row)*width+col)*4];sum+=value;squares+=value*value;
    }
    double mean=sum/(w*h);return std::sqrt(std::max(0.0,squares/(w*h)-mean*mean));
}
void UnderlayTests() {
    Harness h(512,320);h.viewport={0,0,512,320,0,1};uint32_t seed=6789;
    for(int y=0;y<h.height;y++)for(int x=0;x<h.width;x++) {
        seed=1664525*seed+1013904223;
        uint8_t value=static_cast<uint8_t>(36+(seed>>24)%40);
        if(x>220 && x<300 && y>65 && y<270)value=235; // bright semantic-unit input fixture
        size_t at=(static_cast<size_t>(y)*h.width+x)*4;
        h.pixels[at]=h.pixels[at+1]=h.pixels[at+2]=value;
    }
    h.Upload();h.profile={1,0,1,.9f,0,1,1,0,1,1,1,1,.4f,.8f,.04f,0};h.Frame();
    auto raw=Read(h.device.get(),h.context.get(),h.output.get());
    h.profile[6]=.96f;++h.version;h.Frame();auto filtered=Read(h.device.get(),h.context.get(),h.output.get());
    double noise=ColorStddev(filtered,512,20,20,160,260)/ColorStddev(raw,512,20,20,160,260);
    size_t hot=(180*512+260)*4,cold=(180*512+80)*4;
    Check(noise<.30,"underlay removes grain even with environment edges disabled");
    Check(filtered[hot]>210 && filtered[hot]>filtered[cold]+140,"white-hot input remains distinct from cold background");
    Check(h.stage.EdgesForDiagnostics()==nullptr,"thermal underlay allocates no unused environment contour texture");
    Check(h.stage.TextureBytes()==512ull*320*(4+8)+32,"fill-only denoising skips edge, halo and float edge-feature textures");
    h.profile[3]=0;++h.version;h.Frame();auto restored=Read(h.device.get(),h.context.get(),h.output.get());
    Check(ColorStddev(restored,512,20,20,160,260)/ColorStddev(raw,512,20,20,160,260)>.90,"zero suppression restores underlay texture");
    h.profile[3]=1;h.profile[6]=1;++h.version;h.Frame();
    Check(Read(h.device.get(),h.context.get(),h.output.get())==raw,"full-retention true vision bypasses underlay smoothing");
    std::printf("Underlay fixture retained noise stddev=%.3f hot=%u cold=%u\n",noise,filtered[hot],filtered[cold]);
}
void InstrumentTests() {
    Harness h(512,576);
    std::fill(h.pixels.begin(),h.pixels.end(),static_cast<uint8_t>(128));
    for(size_t n=3;n<h.pixels.size();n+=4)h.pixels[n]=255;
    h.Upload();h.profile={1,0,1,0,0,1,1,0,1,1,1,1,.4f,.8f,.04f,.065f};
    Check(NightVisionStage::Valid(h.profile.data(),16),"bounded scan strength uses the existing 16-float camera contract");
    auto bad=h.profile;bad[15]=.081f;Check(!NightVisionStage::Valid(bad.data(),16),"excessive scan contrast rejected");
    bad[15]=-.001f;Check(!NightVisionStage::Valid(bad.data(),16),"negative scan contrast rejected");
    h.Frame();auto first=Read(h.device.get(),h.context.get(),h.output.get());auto memory=h.stage.TextureBytes();
    auto row=[](const std::vector<uint8_t>& image,int y){return image[static_cast<size_t>(y)*512*4];};
    int maximum=0,minimum=255;
    for(int y=32;y<544;y++){int value=row(first,y);maximum=std::max(maximum,value);minimum=std::min(minimum,value);}
    Check(maximum-minimum>=6 && minimum>=123 && maximum<=133,"fine scan rows keep the accepted contrast outside the sweeping front");
    Check(std::equal(first.begin(),first.begin()+512*16*4,h.pixels.begin()),"instrument processing excludes non-world margins");
    bool regularRows=true;
    for(int y=32;y<544;y++)for(int x=1;x<512;x++)
        regularRows&=first[(static_cast<size_t>(y)*512+x)*4]==row(first,y);
    Check(regularRows,"instrument rows are horizontal and regular, not random grain");
    for(int n=0;n<15;n++)h.Frame();auto drifted=Read(h.device.get(),h.context.get(),h.output.get());
    int drift=0;for(int y=400;y<450;y++)drift=std::max(drift,std::abs(int(row(drifted,y))-int(row(first,y))));
    Check(drift>=2,"fine rows drift even in a region outside the moving band");
    for(int n=0;n<45;n++)h.Frame();auto swept=Read(h.device.get(),h.context.get(),h.output.get());
    int peak=0,peakY=0;for(int y=16;y<560;y++)if(row(swept,y)>peak){peak=row(swept,y);peakY=y;}
    double trail=0,ahead=0;
    for(int y=peakY-65;y<peakY-25;y++)trail+=row(swept,y)/40.0;
    for(int y=peakY+25;y<peakY+65;y++)ahead+=row(swept,y)/40.0;
    Check(peak>=147 && peak<=163 && peakY>=172 && peakY<=195,"seven-second front descends to the expected screen location with bounded contrast");
    Check(trail>ahead+3 && trail<140 && ahead>=127 && ahead<=129,"scan front has a softer fading trail behind it, with the region ahead unaffected");
    Check(h.stage.TextureBytes()==memory,"instrument scan adds no textures or extra image passes");
    for(int n=0;n<150;n++)h.Frame();auto wrapped=Read(h.device.get(),h.context.get(),h.output.get());
    int wrapDifference=0;for(size_t n=0;n<first.size();n++)wrapDifference=std::max(wrapDifference,std::abs(int(first[n])-int(wrapped[n])));
    Check(wrapDifference<=1,"seven-second cycle wraps without a full-camera brightness jump");
    for(int n=0;n<35;n++)h.Frame();++h.epoch;h.Frame();
    Check(Read(h.device.get(),h.context.get(),h.output.get())==first,"new scene resets instrument phase without stale bands");
    h.profile[15]=0;++h.version;h.Frame();
    Check(Read(h.device.get(),h.context.get(),h.output.get())==h.pixels,"zero scan strength restores exact natural camera output");
    h.profile[1]=.5f;++h.version;h.Frame();auto rawEdges=Read(h.device.get(),h.context.get(),h.stage.EdgesForDiagnostics());
    h.profile[15]=.065f;++h.version;h.Frame();
    Check(Read(h.device.get(),h.context.get(),h.stage.EdgesForDiagnostics())==rawEdges,"instrument rows never enter edge detection");
    h.Light(8);h.profile[7]=2;h.profile[11]=.25f;h.profile[15]=0;++h.version;h.Frame();
    auto glare=Read(h.device.get(),h.context.get(),h.output.get());
    h.profile[15]=.065f;++h.version;h.Frame();auto scannedGlare=Read(h.device.get(),h.context.get(),h.output.get());
    int glareDifference=0;
    for(size_t n=0;n<glare.size();n++)glareDifference=std::max(glareDifference,std::abs(int(glare[n])-int(scannedGlare[n])));
    Check(glareDifference<=1,"strong actual illumination washes out the scan texture");
    Harness tinyView(256,144);tinyView.profile={1,0,1,0,0,1,1,0,1,1,1,1,.4f,.8f,.04f,0};
    tinyView.Frame();auto smallPlain=Read(tinyView.device.get(),tinyView.context.get(),tinyView.output.get());
    tinyView.profile[15]=.065f;++tinyView.version;tinyView.Frame();
    Check(Read(tinyView.device.get(),tinyView.context.get(),tinyView.output.get())==smallPlain,"fine rows fade below the sampling limit instead of aliasing");
    h.Light(0);h.profile[1]=0;h.profile[15]=.08f;
    std::fill(h.pixels.begin(),h.pixels.end(),static_cast<uint8_t>(0));
    for(size_t n=3;n<h.pixels.size();n+=4)h.pixels[n]=255;
    h.Upload();++h.epoch;h.Frame();for(int n=0;n<60;n++)h.Frame();
    Check(Read(h.device.get(),h.context.get(),h.output.get())==h.pixels,"even the stronger scan front preserves pure black ink");
    std::printf("Instrument fixture peak=%d y=%d trail=%.2f ahead=%.2f drift=%d wrap=%d\n",peak,peakY,trail,ahead,drift,wrapDifference);
}
// Semantic unit mask: exact source-tag/history match, hold on unmatched
// presentation, environment-only exposure drop, white-hot floor and latch.
void UnitMaskTests() {
    Harness h(512,288);h.viewport={0,0,512,288,0,1};
    auto* dev=h.device.get();auto* ctx=h.context.get();
    // Snow scene: bright environment, a slightly brighter actor, and a dark
    // environment strip inside the actor volume (white-hot floor fixture).
    auto paint=[&](uint8_t snow,uint8_t actor,uint8_t pocket) {
        for(int y=0;y<h.height;y++)for(int x=0;x<h.width;x++) {
            size_t at=(static_cast<size_t>(y)*h.width+x)*4;uint8_t v=snow;
            if(x>=200 && x<240 && y>=100 && y<180)v=x<228?actor:pocket;
            h.pixels[at]=h.pixels[at+1]=h.pixels[at+2]=v;h.pixels[at+3]=255;
        }
        h.Upload();
    };
    paint(215,232,232);
    h.profile={1,0,1,0,0,1,1,0,1,1,1,1,.4f,.8f,.04f,0};
    h.Frame();auto plain=Read(dev,ctx,h.output.get());auto plainBytes=h.stage.TextureBytes();
    // Captured source with the AS2 tag; camera maps world (x,y) to stage (x+100,y+50).
    D3D11_VIEWPORT srcStage=FrameSyncParameters::ResolveSourceStageViewport(1024,576,0,0,1024,576);
    com_ptr<ID3D11Texture2D> srcTex;com_ptr<ID3D11ShaderResourceView> srcSrv;
    auto source=[&](int epoch,int frame) {
        std::vector<uint8_t> bgra(1024*576*4,40);
        StampNativeFrameTag(bgra,1024,576,srcStage,epoch,frame);
        D3D11_TEXTURE2D_DESC sd{};sd.Width=1024;sd.Height=576;sd.MipLevels=1;sd.ArraySize=1;sd.SampleDesc.Count=1;
        sd.Format=DXGI_FORMAT_B8G8R8A8_UNORM;sd.Usage=D3D11_USAGE_DEFAULT;sd.BindFlags=D3D11_BIND_SHADER_RESOURCE;
        D3D11_SUBRESOURCE_DATA init{bgra.data(),1024*4,0};
        srcSrv=nullptr;srcTex=nullptr;
        check_hresult(dev->CreateTexture2D(&sd,&init,srcTex.put()));
        check_hresult(dev->CreateShaderResourceView(srcTex.get(),nullptr,srcSrv.put()));
    };
    FrameSyncParameters sync;sync.Prepare(dev);
    auto history=[&](std::initializer_list<int> frames,bool enabled=true) {
        std::vector<FrameCameraHistoryEntry> entries;
        for(int f:frames)entries.push_back({7,f,7,f,100.f,50.f,1.f});
        sync.SetCameraHistory(entries.data(),entries.size());
        const int id[4]{7,*frames.begin(),7,*frames.begin()};
        sync.UpdateParams(ctx,id,1024,576,h.viewport,enabled,true,0,0,1024,576);
    };
    const float actor[8]{300,150,380,310,2,1,0,0}; // stage 400..480 x 200..360 -> output 200..240 x 100..180
    NightVisionUnitInput input;input.syncActive=true;
    input.style[0]=.6f;input.style[1]=3.f;
    source(7,500);input.source=srcSrv.get();
    input.rows[0]={11,actor,1};
    history({500});
    Check(NightVisionStage::ValidUnitStyle(input.style,8),"unit style accepted");
    Check(NightVisionStage::ValidUnitValues(actor,1),"unit volume accepted");
    const float flipped[8]{380,150,300,310,2,1,0,0},badClass[8]{300,150,380,310,4,1,0,0};
    Check(!NightVisionStage::ValidUnitValues(flipped,1) && !NightVisionStage::ValidUnitValues(badClass,1)
        && !NightVisionStage::ValidUnitValues(actor,65),"invalid unit volumes rejected");
    const float badStyle[8]{.6f,.2f,0,0},offStyle[8]{0,3,0,0},badTag[8]{.6f,3,.5f,0},
        badKey[8]{0,0,0,0,.4f,0},badGrain[8]{0,0,0,0,0,0,.2f,0},extras[8]{0,0,0,0,.42f,.72f,.035f,.15f};
    Check(!NightVisionStage::ValidUnitStyle(badStyle,8) && !NightVisionStage::ValidUnitStyle(offStyle,8)
        && !NightVisionStage::ValidUnitStyle(badTag,8) && !NightVisionStage::ValidUnitStyle(badKey,8)
        && !NightVisionStage::ValidUnitStyle(badGrain,8) && !NightVisionStage::ValidUnitStyle(input.style,4),"invalid unit styles rejected");
    Check(NightVisionStage::ValidUnitStyle(extras,8),"camera extras without units accepted");
    h.Frame(&input);
    Check(h.stage.UnitsArmedForDiagnostics() && h.stage.UnitPassesForDiagnostics()==1,"retained unit rows arm one mask pass");
    auto mask=Read(dev,ctx,h.stage.UnitsForDiagnostics());
    auto maskAt=[&](const std::vector<uint8_t>& m,int x,int y,int c){return m[(static_cast<size_t>(y)*512+x)*2+c];};
    Check(maskAt(mask,220,140,0)>=250,"matched slot rasterizes full unit weight at the actor");
    Check(maskAt(mask,220,140,1)>=188 && maskAt(mask,220,140,1)<=194,"class channel encodes enemy");
    Check(maskAt(mask,20,20,0)==0 && maskAt(mask,300,140,0)==0,"environment outside the volume stays unmasked");
    Check(maskAt(mask,199,140,0)>0 && maskAt(mask,199,140,0)<255,"feathered edge is soft outside the actor box");
    auto split=Read(dev,ctx,h.output.get());
    size_t env=(20*512+20)*4,unit=(140*512+214)*4;
    std::printf("Unit mask fixture: plainEnv=%u splitEnv=%u plainUnit=%u splitUnit=%u\n",plain[env],split[env],plain[unit],split[unit]);
    Check(std::abs(int(split[env])-int(std::round(plain[env]*.4)))<=2,"snow environment exposure drops by the separation amount");
    Check(std::abs(int(split[unit])-int(plain[unit]))<=1,"actor keeps its original exposure on snow");
    Check(h.stage.TextureBytes()==plainBytes+512ull*288*2+NightVisionUnitLimit*2*8*16,"unit mask and rows are accounted in texture bytes");
    // Unmatched presentation keeps the last matched mask; a matched empty frame clears it.
    source(7,501);input.source=srcSrv.get();
    h.Frame(&input);
    Check(maskAt(Read(dev,ctx,h.stage.UnitsForDiagnostics()),220,140,0)>=250,"unmatched source frame holds the last matched mask");
    input.rows[0]={12,nullptr,0};history({501});
    h.Frame(&input);
    Check(maskAt(Read(dev,ctx,h.stage.UnitsForDiagnostics()),220,140,0)==0,"matched frame without units clears the held mask");
    // Wrong identity on a fresh stage never draws another frame's units.
    {
        Harness fresh(512,288);fresh.viewport=h.viewport;fresh.pixels=h.pixels;fresh.Upload();fresh.profile=h.profile;
        NightVisionUnitInput wrong=input;wrong.rows[0]={13,actor,1};
        FrameSyncParameters freshSync;freshSync.Prepare(fresh.device.get());
        FrameCameraHistoryEntry e{7,500,7,500,100.f,50.f,1.f};freshSync.SetCameraHistory(&e,1);
        const int id[4]{7,500,7,500};freshSync.UpdateParams(fresh.context.get(),id,1024,576,fresh.viewport,true,true,0,0,1024,576);
        std::vector<uint8_t> bgra(1024*576*4,40);StampNativeFrameTag(bgra,1024,576,srcStage,7,499);
        D3D11_TEXTURE2D_DESC sd{};sd.Width=1024;sd.Height=576;sd.MipLevels=1;sd.ArraySize=1;sd.SampleDesc.Count=1;
        sd.Format=DXGI_FORMAT_B8G8R8A8_UNORM;sd.Usage=D3D11_USAGE_DEFAULT;sd.BindFlags=D3D11_BIND_SHADER_RESOURCE;
        D3D11_SUBRESOURCE_DATA init{bgra.data(),1024*4,0};com_ptr<ID3D11Texture2D> t;com_ptr<ID3D11ShaderResourceView> v;
        check_hresult(fresh.device->CreateTexture2D(&sd,&init,t.put()));check_hresult(fresh.device->CreateShaderResourceView(t.get(),nullptr,v.put()));
        wrong.source=v.get();fresh.Frame(&wrong);
        auto wrongMask=Read(fresh.device.get(),fresh.context.get(),fresh.stage.UnitsForDiagnostics());
        Check(std::all_of(wrongMask.begin(),wrongMask.end(),[](uint8_t b){return b==0;}),"wrong source tag draws no unit mask");
        auto wrongEpoch=bgra;StampNativeFrameTag(wrongEpoch,1024,576,srcStage,8,500);
        fresh.context->UpdateSubresource(t.get(),0,nullptr,wrongEpoch.data(),1024*4,0);fresh.Frame(&wrong);
        wrongMask=Read(fresh.device.get(),fresh.context.get(),fresh.stage.UnitsForDiagnostics());
        Check(std::all_of(wrongMask.begin(),wrongMask.end(),[](uint8_t b){return b==0;}),"wrong source epoch draws no unit mask");
    }
    // Disarmed paths are exactly the previous camera.
    source(7,500);input.source=srcSrv.get();input.rows[0]={14,actor,1};history({500});
    NightVisionUnitInput noRows=input;noRows.rows={};h.Frame(&noRows);
    Check(Read(dev,ctx,h.output.get())==plain && !h.stage.UnitsArmedForDiagnostics(),"no retained unit rows keeps the exact old camera");
    NightVisionUnitInput unsynced=input;unsynced.syncActive=false;h.Frame(&unsynced);
    Check(Read(dev,ctx,h.output.get())==plain,"inactive frame sync keeps the exact old camera");
    NightVisionUnitInput off=input;off.style[0]=0;off.style[1]=0;h.Frame(&off);
    Check(Read(dev,ctx,h.output.get())==plain && h.stage.TextureBytes()==plainBytes && h.stage.UnitsForDiagnostics()==nullptr,
        "zero separation releases the unit mask and restores the exact old camera");
    // White-hot floor: dark environment inside the volume is not treated as heat.
    paint(215,232,60);h.Frame();auto pocketPlain=Read(dev,ctx,h.output.get());
    h.Frame(&input);auto noFloor=Read(dev,ctx,h.output.get());
    NightVisionUnitInput hot=input;hot.style[3]=.675f;hot.rows[0]={15,actor,1};h.Frame(&hot);auto floor=Read(dev,ctx,h.output.get());
    size_t pocket=(140*512+234)*4,body=(140*512+214)*4;
    std::printf("White-hot floor fixture: pocketPlain=%u noFloor=%u floor=%u body=%u/%u\n",pocketPlain[pocket],noFloor[pocket],floor[pocket],pocketPlain[body],floor[body]);
    Check(std::abs(int(noFloor[pocket])-int(pocketPlain[pocket]))<=1,"without a floor the whole volume keeps exposure");
    Check(std::abs(int(floor[pocket])-int(std::round(pocketPlain[pocket]*.4)))<=2,"white-hot floor darkens cold pixels inside the volume");
    Check(std::abs(int(floor[body])-int(pocketPlain[body]))<=1,"white-hot actor above the floor keeps exposure");
    // Chroma tag: inside the volume only luminance-neutral tagged pixels stay hot,
    // so bright snow inside the actor box is darkened like the rest of the scene.
    paint(215,232,232);
    for(int y=100;y<180;y++)for(int x=200;x<228;x++){size_t at=(static_cast<size_t>(y)*h.width+x)*4;h.pixels[at]=252;h.pixels[at+1]=224;h.pixels[at+2]=252;}
    h.Upload();h.Frame();auto tagPlain=Read(dev,ctx,h.output.get());
    NightVisionUnitInput tagged=input;tagged.style[2]=1;tagged.style[3]=.675f;tagged.rows[0]={16,actor,1};h.Frame(&tagged);
    auto tagSplit=Read(dev,ctx,h.output.get());
    std::printf("Unit chroma tag fixture: bodyPlain=%u body=%u snowInBox=%u/%u\n",tagPlain[body+1],tagSplit[body+1],tagPlain[pocket],tagSplit[pocket]);
    Check(std::abs(int(tagSplit[body+1])-int(tagPlain[body+1]))<=1,"tagged actor pixels keep exposure");
    Check(std::abs(int(tagSplit[pocket])-int(std::round(tagPlain[pocket]*.4)))<=2,"untagged bright snow inside the volume is darkened");
    // Camera extras work without units: exposure key lowers gain only for a bright frame;
    // grain and vignette change the image; zero extras stay byte-identical.
    {
        Harness bright(256,144);bright.viewport={0,0,256,144,0,1};
        std::fill(bright.pixels.begin(),bright.pixels.end(),static_cast<uint8_t>(225));
        for(size_t n=3;n<bright.pixels.size();n+=4)bright.pixels[n]=255;
        bright.Upload();bright.profile={1,0,1,0,0,1,1,0,1,1,1,1,.88f,.4f,.04f,0};
        NightVisionUnitInput zero;bright.Frame(&zero);for(int n=0;n<40;n++)bright.Frame(&zero);
        float plainGain=bright.Gain();auto zeroOut=Read(bright.device.get(),bright.context.get(),bright.output.get());
        bright.Frame();Check(Read(bright.device.get(),bright.context.get(),bright.output.get())==zeroOut,"zero camera extras equal the old camera");
        NightVisionUnitInput key;key.style[4]=.42f;key.style[5]=.72f;for(int n=0;n<60;n++)bright.Frame(&key);
        float keyed=bright.Gain();
        std::printf("Exposure key fixture: plainGain=%.3f keyedGain=%.3f\n",plainGain,keyed);
        Check(plainGain>.999f && keyed<.85f && keyed>=.719f,"bright frame lowers camera gain down to the exposure floor");
        std::fill(bright.pixels.begin(),bright.pixels.end(),static_cast<uint8_t>(60));
        for(size_t n=3;n<bright.pixels.size();n+=4)bright.pixels[n]=255;
        bright.Upload();++bright.epoch;for(int n=0;n<60;n++)bright.Frame(&key);
        Check(bright.Gain()>.999f,"dark frame keeps full gain with an exposure key");
        NightVisionUnitInput sig;sig.style[6]=.035f;sig.style[7]=.15f;bright.Frame(&sig);
        auto grain=Read(bright.device.get(),bright.context.get(),bright.output.get());
        size_t centre=(72*256+128)*4,corner=(2*256+2)*4;int differ=0;
        for(size_t n=0;n<grain.size();n+=4)if(grain[n+1]!=60)++differ;
        std::printf("Signature fixture: centre=%u corner=%u varied=%d\n",grain[centre+1],grain[corner+1],differ);
        Check(differ>256*144/4,"grain varies many dark pixels");
        Check(grain[corner+1]<grain[centre+1] || grain[corner+1]<55,"vignette darkens the corner");
    }
    // Allocation failure latches with zero leaked unit bytes, then recovers on resize.
    {
        NightVisionStage latched;latched.InjectAllocationFaultForTests(1);
        D3D11_VIEWPORT vp{0,0,512,288,0,1};
        latched.Apply(dev,ctx,h.output.get(),h.target.get(),vp,h.profile.data(),1,1,100.0,false,&input);
        Check(latched.TextureBytes()==0 && latched.UnitsForDiagnostics()==nullptr && latched.AllocationLatched(),
            "unit mask allocation fault degrades with zero leaked bytes");
        latched.Apply(dev,ctx,h.output.get(),h.target.get(),vp,h.profile.data(),1,1,133.0,false,&input);
        Check(latched.TextureBytes()==0 && latched.UnitPassesForDiagnostics()==0,"unit mask allocation fault latches the failed resolution");
        latched.Apply(dev,ctx,h.output.get(),h.target.get(),vp,h.profile.data(),2,1,166.0,false,nullptr);
        latched.Reset(true);
        latched.Apply(dev,ctx,h.output.get(),h.target.get(),vp,h.profile.data(),3,1,200.0,false,&input);
        Check(latched.UnitsForDiagnostics()!=nullptr && latched.TextureBytes()>0,"reset clears the latch and restores the unit mask");
    }
    // Explicit fixture timing for the optional pass, not live WGC evidence.
    {
        Harness large(2048,1184);large.viewport={0,16,2048,1152,0,1};large.profile=h.profile;
        FrameSyncParameters largeSync;largeSync.Prepare(large.device.get());
        std::vector<FrameCameraHistoryEntry> entries;for(int f=500;f<508;f++)entries.push_back({7,f,7,f,0.f,0.f,1.f});
        largeSync.SetCameraHistory(entries.data(),entries.size());
        const int id[4]{7,500,7,500};largeSync.UpdateParams(large.context.get(),id,1024,576,large.viewport,true,true,0,0,1024,576);
        std::vector<uint8_t> bgra(1024*576*4,40);StampNativeFrameTag(bgra,1024,576,srcStage,7,500);
        D3D11_TEXTURE2D_DESC sd{};sd.Width=1024;sd.Height=576;sd.MipLevels=1;sd.ArraySize=1;sd.SampleDesc.Count=1;
        sd.Format=DXGI_FORMAT_B8G8R8A8_UNORM;sd.Usage=D3D11_USAGE_DEFAULT;sd.BindFlags=D3D11_BIND_SHADER_RESOURCE;
        D3D11_SUBRESOURCE_DATA init{bgra.data(),1024*4,0};com_ptr<ID3D11Texture2D> t;com_ptr<ID3D11ShaderResourceView> v;
        check_hresult(large.device->CreateTexture2D(&sd,&init,t.put()));check_hresult(large.device->CreateShaderResourceView(t.get(),nullptr,v.put()));
        std::vector<float> crowd(64*8,0.f);
        for(int i=0;i<64;i++){float* p=crowd.data()+i*8;p[0]=float(i*15);p[1]=200;p[2]=float(i*15+30);p[3]=330;p[4]=float(i%4);p[5]=1;}
        NightVisionUnitInput many;many.source=v.get();many.syncActive=true;many.style[0]=.6f;many.style[1]=4;
        for(int i=0;i<8;i++)many.rows[i]={static_cast<uint64_t>(100+i),crowd.data(),64};
        auto timed=[&](const NightVisionUnitInput* u) {
            large.Frame(u);(void)Read(large.device.get(),large.context.get(),large.output.get());
            auto start=std::chrono::steady_clock::now();for(int n=0;n<60;n++)large.Frame(u);
            (void)Read(large.device.get(),large.context.get(),large.output.get());
            return std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-start).count()/60;
        };
        double without=timed(nullptr),with=timed(&many);
        std::printf("Unit mask GPU fixture 2048x1184 64 units: plain=%.3fms units=%.3fms bytes=%llu\n",without,with,
            static_cast<unsigned long long>(large.stage.TextureBytes()));
        Check(large.stage.UnitsArmedForDiagnostics(),"64-unit full history arms the mask pass");
    }
}
void Replay(const char* inputPath,const char* outputPath,const char* cameraPath=nullptr,bool useCameraLut=false,const char* lutPath=nullptr,double seconds=0) {
    std::ifstream input(inputPath,std::ios::binary);uint32_t dimensions[2]{};
    input.read(reinterpret_cast<char*>(dimensions),8);
    if(!input || dimensions[0]<32 || dimensions[0]>1024 || dimensions[1]<32 || dimensions[1]>576)
        throw std::runtime_error("Replay expects logical-sized BGRA input");
    Harness h(static_cast<int>(dimensions[0]),static_cast<int>(dimensions[1]));
    h.viewport={0,0,static_cast<float>(h.width),static_cast<float>(h.height),0,1};
    input.read(reinterpret_cast<char*>(h.pixels.data()),static_cast<std::streamsize>(h.pixels.size()));
    if(!input)throw std::runtime_error("Incomplete replay pixels");
    if(cameraPath) {
        std::ifstream camera(cameraPath,std::ios::binary);std::array<float,16> settings{};
        camera.read(reinterpret_cast<char*>(h.profile.data()),64);
        camera.read(reinterpret_cast<char*>(settings.data()),64);
        if(!camera || !NightVisionStage::Valid(h.profile.data(),16))throw std::runtime_error("Invalid replay camera settings");
        h.context->UpdateSubresource(h.grade.get(),0,nullptr,settings.data(),0,0);
        if(lutPath) {
            std::ifstream lutInput(lutPath,std::ios::binary);std::vector<uint8_t> bytes(32*32*32*4);
            lutInput.read(reinterpret_cast<char*>(bytes.data()),static_cast<std::streamsize>(bytes.size()));
            if(!lutInput || lutInput.peek()!=std::char_traits<char>::eof())throw std::runtime_error("Invalid managed replay LUT");
            h.RawLut(bytes);
        } else if(useCameraLut)h.MatrixLut(settings);
    }
    if(!std::isfinite(seconds) || seconds<0 || seconds>20)throw std::runtime_error("Replay time must be within the scan cycle");
    h.Upload();h.Frame();for(int n=0;n<static_cast<int>(std::round(seconds*30));n++)h.Frame();
    auto pixels=Read(h.device.get(),h.context.get(),cameraPath?h.output.get():h.stage.EdgesForDiagnostics());
    std::ofstream output(outputPath,std::ios::binary);
    output.write(reinterpret_cast<const char*>(dimensions),8);
    output.write(reinterpret_cast<const char*>(pixels.data()),static_cast<std::streamsize>(pixels.size()));
    if(!output)throw std::runtime_error("Unable to write replay mask");
    std::printf("Replayed original frame on production GPU structure stage: %ux%u\n",dimensions[0],dimensions[1]);
}
}
int main(int argc,char** argv) {
    try {
        if(argc==3){Replay(argv[1],argv[2]);return 0;}
        if(argc==6 && std::strcmp(argv[1],"--camera-lut-file")==0){
            Replay(argv[2],argv[5],argv[3],false,argv[4]);return 0;
        }
        if(argc==7 && std::strcmp(argv[1],"--camera-lut-file-time")==0){
            Replay(argv[2],argv[5],argv[3],false,argv[4],std::stod(argv[6]));return 0;
        }
        if(argc==5 && (std::strcmp(argv[1],"--camera")==0 || std::strcmp(argv[1],"--camera-lut")==0)){
            Replay(argv[2],argv[4],argv[3],std::strcmp(argv[1],"--camera-lut")==0);return 0;
        }
        Harness h(512,320);auto bad=h.profile;bad[14]=NAN;
        Check(NightVisionStage::Valid(h.profile.data(),16),"valid authored settings");
        Check(!NightVisionStage::Valid(bad.data(),16),"nonfinite rejected");
        Check(!NightVisionStage::Valid(h.profile.data(),15),"wrong ABI count rejected");
        h.profile[0]=0;h.profile.fill(0);h.Frame();
        Check(Read(h.device.get(),h.context.get(),h.output.get())==h.pixels,"disabled is exact bypass");
        h.profile={1,0,1,1,0,1,1,0,1,1,1,1,.4f,.8f,.04f,0};++h.version;h.Frame();
        auto identity=Read(h.device.get(),h.context.get(),h.output.get());
        int maxError=0;for(size_t n=0;n<identity.size();n++)maxError=std::max(maxError,std::abs(static_cast<int>(identity[n])-h.pixels[n]));
        Check(maxError<=1,"true vision identity including letterbox");
        Check(h.Gain()>.999f,"white artwork does not trigger glare");
        h.profile={1,.62f,1.1f,.72f,.22f,1.8f,.70f,.95f,.46f,1,.49f,.85f,.4f,.8f,.045f,0};++h.version;h.Frame();
        auto edged=Read(h.device.get(),h.context.get(),h.output.get());size_t at=(static_cast<size_t>(h.height/2)*h.width+h.width/4)*4;
        Check(edged[at+1]>h.pixels[at+1],"outline raises boundary brightness");
        Check(std::equal(edged.begin(),edged.begin()+h.width*16*4,h.pixels.begin()),"camera excludes top margin and HUD domain");
        h.Light(8);h.Frame();float attacked=h.Gain();
        Check(attacked<.8f,"strong actual light attacks camera gain within a frame");
        for(int n=0;n<12;n++)h.Frame();float blinded=h.Gain();
        Check(blinded>=.399f && blinded<.45f,"gain reaches authored floor");
        auto glare=Read(h.device.get(),h.context.get(),h.output.get());
        Check(glare[at+1]>edged[at+1],"local strong light washes out assisted details");
        h.Light(0);h.Frame();float recoveryStart=h.Gain();
        Check(recoveryStart>blinded && recoveryStart<.55f,"recovery is slower than attack");
        for(int n=0;n<90;n++)h.Frame();Check(h.Gain()>.97f,"gain recovers after light leaves");
        h.Light(8);for(int n=0;n<12;n++)h.Frame();h.Light(0);++h.epoch;h.Frame();
        Check(h.Gain()>.999f,"pause or scene epoch resets old blindness");
        h.Light(8);for(int n=0;n<12;n++)h.Frame();h.Light(0);++h.version;h.Frame();
        Check(h.Gain()>.999f,"profile change resets exposure");
        h.GreenLut();h.profile[1]=0;h.profile[6]=1;h.profile[7]=0;++h.version;h.Frame();
        auto green=Read(h.device.get(),h.context.get(),h.output.get());size_t white=(static_cast<size_t>(h.height/2)*h.width+h.width/8)*4;
        Check(green[white+1]>210 && green[white]<40 && green[white+2]<40,"selected LUT grades the composed camera input");
        Check(std::equal(green.begin(),green.begin()+h.width*16*4,h.pixels.begin()),"LUT pass still excludes non-world margins");
        Harness large(2048,1184);large.Frame();
        Check(large.stage.TextureBytes()<24*1024*1024,"large output keeps bounded logical structure buffers");
        // Explicit fixture timing, not live WGC/E2E performance evidence.
        auto start=std::chrono::steady_clock::now();for(int n=0;n<60;n++)large.Frame();
        auto result=Read(large.device.get(),large.context.get(),large.output.get());(void)result;
        double ms=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-start).count()/60;
        std::printf("NightVision GPU fixture 2048x1184 mean submission+drain ms=%.3f bytes=%llu\n",ms,static_cast<unsigned long long>(large.stage.TextureBytes()));
        TextureTests();
        UnderlayTests();
        InstrumentTests();
        CompositorReliabilityTests();
        UnitMaskTests();
        std::printf("NightVision GPU Tests Passed: %d\nNightVision GPU Tests Failed: %d\n",passed,failed);
        return failed?1:0;
    } catch(const winrt::hresult_error& e) {std::printf("D3D failure 0x%08lx\n",static_cast<unsigned long>(e.code().value));return 2;}
    catch(const std::exception& e){std::printf("Replay failure: %s\n",e.what());return 2;}
}
