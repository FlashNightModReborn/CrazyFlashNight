#pragma once
#include <array>
#include "CasSourceStage.h"
// Also projected into the generated laboratory renderer.
constexpr double NightVisionScanCycleSeconds=7.0;
// Optional semantic unit mask input. rows[i] belongs to FrameSync camera-history
// index i (newest first); version 0 marks a retained frame without unit rows.
// Values are 8 floats per unit: world xmin,ymin,xmax,ymax, class, heat, 0, 0.
constexpr int NightVisionUnitLimit=64;
struct NightVisionUnitRow { uint64_t version=0; const float* values=nullptr; int count=0; };
struct NightVisionUnitInput {
    ID3D11ShaderResourceView* source=nullptr; // captured frame carrying the source tag
    std::array<NightVisionUnitRow,8> rows{};
    bool syncActive=false;
    float style[8]{}; // separation, feather (stage px), unit chroma tag (0/1), white-hot floor,
                      // exposure key, exposure floor, grain, vignette (camera extras, independent of units)
};
// Bounded GPU camera stage. No readback, per-unit texture, or CPU color scan.
class NightVisionStage {
    struct Surface {
        winrt::com_ptr<ID3D11Texture2D> texture;
        winrt::com_ptr<ID3D11RenderTargetView> target;
        winrt::com_ptr<ID3D11ShaderResourceView> source;
    };
    Surface world_,edge_,blur_,gain_[2],guide_[2],features_,units_;
    winrt::com_ptr<ID3D11PixelShader> edgeShader_,blurShader_,meterShader_,finalShader_;
    winrt::com_ptr<ID3D11PixelShader> featureShader_,horizontalShader_,verticalShader_,jointShader_;
    winrt::com_ptr<ID3D11VertexShader> vertex_;
    winrt::com_ptr<ID3D11Buffer> constants_;
    winrt::com_ptr<ID3D11SamplerState> sampler_;
    // Unit mask resources are created only for a separating profile.
    winrt::com_ptr<ID3D11VertexShader> unitVertex_,unitClearVertex_;
    winrt::com_ptr<ID3D11PixelShader> unitPixel_,unitClearPixel_;
    winrt::com_ptr<ID3D11Texture2D> unitRowsTexture_;
    winrt::com_ptr<ID3D11ShaderResourceView> unitRows_;
    winrt::com_ptr<ID3D11Buffer> unitSlots_;
    winrt::com_ptr<ID3D11BlendState> unitBlend_;
    std::array<uint64_t,8> unitUploaded_{};
    int unitWidth_=0,unitHeight_=0;
    bool unitHold_=false,unitsArmed_=false;
    uint64_t unitPasses_=0;
    int width_=0,height_=0,maskWidth_=0,maskHeight_=0,gainIndex_=0;
    StageAllocationGuard allocGuard_;
    uint64_t version_=0,epoch_=0;
    double lastMs_=0;
    double scanSeconds_=0;
    double grainSeconds_=0;
    bool exposureValid_=false;
    bool adaptive_=false,edgesEnabled_=false;
    static void Make(ID3D11Device* device,Surface& s,int w,int h,DXGI_FORMAT format,bool createTarget=true) {
        D3D11_TEXTURE2D_DESC d{};d.Width=w;d.Height=h;d.MipLevels=1;d.ArraySize=1;
        d.Format=format;d.SampleDesc.Count=1;d.Usage=D3D11_USAGE_DEFAULT;
        d.BindFlags=D3D11_BIND_SHADER_RESOURCE|(createTarget?D3D11_BIND_RENDER_TARGET:0);
        winrt::check_hresult(device->CreateTexture2D(&d,nullptr,s.texture.put()));
        if(createTarget)winrt::check_hresult(device->CreateRenderTargetView(s.texture.get(),nullptr,s.target.put()));
        winrt::check_hresult(device->CreateShaderResourceView(s.texture.get(),nullptr,s.source.put()));
    }
    void Initialize(ID3D11Device* device) {
        if(sampler_)return;
        auto vs=CompositorShaders::NVS;
        winrt::check_hresult(device->CreateVertexShader(vs.data,vs.size,nullptr,vertex_.put()));
        auto make=[&](CompositorShaders::Bytecode code,winrt::com_ptr<ID3D11PixelShader>& p) {
            winrt::check_hresult(device->CreatePixelShader(code.data,code.size,nullptr,p.put()));
        };
        make(CompositorShaders::NEPS,edgeShader_);make(CompositorShaders::NBPS,blurShader_);
        make(CompositorShaders::NMPS,meterShader_);make(CompositorShaders::NFPS,finalShader_);
        make(CompositorShaders::NAPS,featureShader_);make(CompositorShaders::NHPS,horizontalShader_);
        make(CompositorShaders::NVPS,verticalShader_);make(CompositorShaders::NJPS,jointShader_);
        D3D11_BUFFER_DESC cb{};cb.ByteWidth=144;cb.Usage=D3D11_USAGE_DEFAULT;cb.BindFlags=D3D11_BIND_CONSTANT_BUFFER;
        winrt::check_hresult(device->CreateBuffer(&cb,nullptr,constants_.put()));
        D3D11_SAMPLER_DESC sd{};sd.Filter=D3D11_FILTER_MIN_MAG_MIP_LINEAR;
        sd.AddressU=sd.AddressV=sd.AddressW=D3D11_TEXTURE_ADDRESS_CLAMP;sd.MaxLOD=0;
        winrt::check_hresult(device->CreateSamplerState(&sd,sampler_.put()));
    }
    void InitializeUnits(ID3D11Device* device) {
        if(unitBlend_)return;
        auto vs=CompositorShaders::NUVS;
        winrt::check_hresult(device->CreateVertexShader(vs.data,vs.size,nullptr,unitVertex_.put()));
        auto clear=CompositorShaders::NUCVS;
        winrt::check_hresult(device->CreateVertexShader(clear.data,clear.size,nullptr,unitClearVertex_.put()));
        auto ps=CompositorShaders::NUPS;
        winrt::check_hresult(device->CreatePixelShader(ps.data,ps.size,nullptr,unitPixel_.put()));
        auto clearPs=CompositorShaders::NUCPS;
        winrt::check_hresult(device->CreatePixelShader(clearPs.data,clearPs.size,nullptr,unitClearPixel_.put()));
        D3D11_TEXTURE2D_DESC td{};td.Width=NightVisionUnitLimit*2;td.Height=8;td.MipLevels=1;td.ArraySize=1;
        td.Format=DXGI_FORMAT_R32G32B32A32_FLOAT;td.SampleDesc.Count=1;td.Usage=D3D11_USAGE_DEFAULT;td.BindFlags=D3D11_BIND_SHADER_RESOURCE;
        winrt::check_hresult(device->CreateTexture2D(&td,nullptr,unitRowsTexture_.put()));
        winrt::check_hresult(device->CreateShaderResourceView(unitRowsTexture_.get(),nullptr,unitRows_.put()));
        D3D11_BUFFER_DESC bd{};bd.ByteWidth=sizeof(float)*32;bd.Usage=D3D11_USAGE_DEFAULT;bd.BindFlags=D3D11_BIND_CONSTANT_BUFFER;
        winrt::check_hresult(device->CreateBuffer(&bd,nullptr,unitSlots_.put()));
        D3D11_BLEND_DESC b{};auto& r=b.RenderTarget[0];
        r.BlendEnable=TRUE;r.SrcBlend=r.SrcBlendAlpha=D3D11_BLEND_ONE;r.DestBlend=r.DestBlendAlpha=D3D11_BLEND_ONE;
        r.BlendOp=r.BlendOpAlpha=D3D11_BLEND_OP_MAX;r.RenderTargetWriteMask=D3D11_COLOR_WRITE_ENABLE_ALL;
        winrt::check_hresult(device->CreateBlendState(&b,unitBlend_.put()));
        unitUploaded_.fill(0);
    }
    void ReleaseUnits() noexcept {
        units_=Surface{};unitVertex_=nullptr;unitClearVertex_=nullptr;unitPixel_=nullptr;unitClearPixel_=nullptr;
        unitRows_=nullptr;unitRowsTexture_=nullptr;unitSlots_=nullptr;unitBlend_=nullptr;
        unitUploaded_.fill(0);unitWidth_=unitHeight_=0;unitHold_=false;unitsArmed_=false;
    }
    static bool AnyUnitRow(const NightVisionUnitInput* units) {
        if(!units)return false;
        for(const auto& row:units->rows)if(row.version)return true;
        return false;
    }
    // Upload retained rows lazily, then clear-on-match and max-blend the volumes.
    void DrawUnits(ID3D11DeviceContext* context,const NightVisionUnitInput& units) {
        float slots[32]{};UINT maxCount=0,used=0;
        for(size_t i=0;i<units.rows.size();++i) {
            const auto& row=units.rows[i];
            if(!row.version || row.count<0 || row.count>NightVisionUnitLimit || (row.count>0 && !row.values))continue;
            const UINT slot=static_cast<UINT>(row.version%8);
            if(used&(1u<<slot))continue;
            used|=1u<<slot;
            if(row.count>0 && unitUploaded_[slot]!=row.version) {
                D3D11_BOX box{0,slot,0,static_cast<UINT>(row.count)*2,slot+1,1};
                context->UpdateSubresource(unitRowsTexture_.get(),0,&box,row.values,static_cast<UINT>(row.count)*32,0);
                unitUploaded_[slot]=row.version;
            }
            slots[i*4]=static_cast<float>(slot);slots[i*4+1]=static_cast<float>(row.count);slots[i*4+2]=1.f;
            maxCount=std::max(maxCount,static_cast<UINT>(row.count));
        }
        context->UpdateSubresource(unitSlots_.get(),0,nullptr,slots,0,0);
        auto slotBuffer=unitSlots_.get();context->VSSetConstantBuffers(9,1,&slotBuffer);
        ID3D11ShaderResourceView* inputs[2]={units.source,unitRows_.get()};context->VSSetShaderResources(10,2,inputs);
        auto target=units_.target.get();context->OMSetRenderTargets(1,&target,nullptr);
        D3D11_VIEWPORT v{0,0,static_cast<float>(unitWidth_),static_cast<float>(unitHeight_),0,1};context->RSSetViewports(1,&v);
        if(!unitHold_) {const float zero[4]{};context->ClearRenderTargetView(target,zero);unitHold_=true;}
        context->OMSetBlendState(nullptr,nullptr,0xffffffff);
        context->VSSetShader(unitClearVertex_.get(),nullptr,0);context->PSSetShader(unitClearPixel_.get(),nullptr,0);
        context->Draw(3,0);
        if(maxCount) {
            context->VSSetShader(unitVertex_.get(),nullptr,0);context->PSSetShader(unitPixel_.get(),nullptr,0);
            context->OMSetBlendState(unitBlend_.get(),nullptr,0xffffffff);
            context->DrawInstanced(6,maxCount,0,0);
            context->OMSetBlendState(nullptr,nullptr,0xffffffff);
        }
        ID3D11ShaderResourceView* empty[2]={};context->VSSetShaderResources(10,2,empty);
        context->OMSetRenderTargets(0,nullptr,nullptr);
        context->VSSetShader(vertex_.get(),nullptr,0);
        ++unitPasses_;
    }
public:
    static bool ValidUnitStyle(const float* s,int count) {
        if(!s || count!=8)return false;
        for(int i=0;i<8;i++)if(!std::isfinite(s[i]))return false;
        // Camera extras: exposure key 0..1 (0 disables, then floor must be 0),
        // floor .3..1, grain 0..0.15, vignette 0..0.5.
        bool extras=s[4]>=0 && s[4]<=1 && (s[4]==0?s[5]==0:(s[5]>=.3f && s[5]<=1))
            && s[6]>=0 && s[6]<=.15f && s[7]>=0 && s[7]<=.5f;
        if(!extras)return false;
        if(s[0]==0)return s[1]==0 && s[2]==0 && s[3]==0;
        return s[0]>0 && s[0]<=1 && s[1]>=.5f && s[1]<=8 && (s[2]==0 || s[2]==1) && s[3]>=0 && s[3]<=1;
    }
    // Values follow NightVisionUnitRow: 8 finite floats with a positive world box.
    static bool ValidUnitValues(const float* p,int count) {
        if(count<0 || count>NightVisionUnitLimit || (count>0 && !p))return false;
        for(int i=0;i<count;++i,p+=8) {
            for(int k=0;k<8;++k)if(!std::isfinite(p[k]))return false;
            for(int k=0;k<4;++k)if(std::abs(p[k])>1000000.f)return false;
            if(!(p[2]>p[0]) || !(p[3]>p[1]) || p[4]!=std::floor(p[4]) || p[4]<0 || p[4]>3
                || p[5]<0 || p[5]>1 || p[6]!=0 || p[7]!=0)return false;
        }
        return true;
    }
    uint64_t UnitPassesForDiagnostics() const {return unitPasses_;}
    bool UnitsArmedForDiagnostics() const {return unitsArmed_;}
    ID3D11Texture2D* UnitsForDiagnostics() const {return units_.texture.get();}
    bool AllocationLatched() const {return allocGuard_.failedWidth!=0;}
private:
public:
    static bool Valid(const float* p,int count) {
        if(!p || count!=16)return false;
        for(int i=0;i<16;i++)if(!std::isfinite(p[i]))return false;
        if(p[0]==0) {for(int i=1;i<16;i++)if(p[i]!=0)return false;return true;}
        return p[0]==1 && p[1]>=0 && p[1]<=2 && p[2]>=.5f && p[2]<=3 && p[3]>=0 && p[3]<=1
            && p[4]>=0 && p[4]<=1 && p[5]>=1 && p[5]<=6 && p[6]>=.15f && p[6]<=1 && p[7]>=0 && p[7]<=2
            && p[8]>=0 && p[8]<=1 && p[9]>=0 && p[9]<=1 && p[10]>=0 && p[10]<=1 && p[11]>=.25f && p[11]<=8
            && p[12]>=.15f && p[12]<=1 && p[13]>=.05f && p[13]<=2 && p[14]>=.01f && p[14]<=.5f && p[15]>=0 && p[15]<=.08f;
    }
    void InjectAllocationFaultForTests(int count=1,HRESULT hr=E_OUTOFMEMORY) noexcept {
        allocGuard_.InjectFault(count,hr);
    }
    void Reset(bool clearFailureLatch=true) noexcept {
        world_=Surface{};edge_=Surface{};blur_=Surface{};gain_[0]=Surface{};gain_[1]=Surface{};
        guide_[0]=Surface{};guide_[1]=Surface{};features_=Surface{};adaptive_=false;edgesEnabled_=false;
        ReleaseUnits();
        width_=height_=maskWidth_=maskHeight_=0;exposureValid_=false;lastMs_=0;scanSeconds_=0;grainSeconds_=0;
        if(clearFailureLatch)allocGuard_.ClearLatch();
    }
    uint64_t TextureBytes() const {return width_?static_cast<uint64_t>(width_)*height_*4+static_cast<uint64_t>(maskWidth_)*maskHeight_*((edgesEnabled_?2:0)+(adaptive_?8:0)+(features_.texture?8:0))+32
        +(units_.texture?static_cast<uint64_t>(unitWidth_)*unitHeight_*2+NightVisionUnitLimit*2*8*16:0):0;}
    ID3D11Texture2D* GainForDiagnostics() const {return gain_[gainIndex_].texture.get();}
    ID3D11Texture2D* EdgesForDiagnostics() const {return edge_.texture.get();}
    // Caller binds the selected grade at b0, LUT at t1/s1, HDR fields at t3/t6,
    // point/scene light uniforms at b4/b6, and a full-screen raster state.
    // With units, the caller's FrameSync b8 (camera history, source geometry)
    // must describe units->source; rows outside that history never draw.
    void Apply(ID3D11Device* device,ID3D11DeviceContext* context,ID3D11Texture2D* composed,
            ID3D11RenderTargetView* output,const D3D11_VIEWPORT& viewport,const float* settings,
            uint64_t version,uint64_t epoch,double nowMs,bool lutActive,const NightVisionUnitInput* units=nullptr) {
        if(settings[0]!=1){Reset(true);return;}
        D3D11_TEXTURE2D_DESC d{};composed->GetDesc(&d);
        const int w=static_cast<int>(d.Width),h=static_cast<int>(d.Height);
        if(allocGuard_.IsLatched(w,h)) {
            context->OMSetRenderTargets(1,&output,nullptr);context->RSSetViewports(1,&viewport);
            return;
        }
        bool edges=settings[1]>0;
        bool adaptive=settings[3]>0 && (settings[1]>0 || settings[6]<1);
        int mw=settings[1]>0 || adaptive?std::max(1,std::min(1024,static_cast<int>(viewport.Width))):1;
        int mh=settings[1]>0 || adaptive?std::max(1,std::min(576,static_cast<int>(viewport.Height))):1;
        // Unit mask: half logical resolution is enough for feathered volumes.
        bool styled=units && ValidUnitStyle(units->style,8);
        bool unitsWanted=styled && units->style[0]>0;
        int uw=std::max(1,std::min(512,static_cast<int>(viewport.Width)));
        int uh=std::max(1,std::min(288,static_cast<int>(viewport.Height)));
        bool needSurfaces=width_!=w || height_!=h || maskWidth_!=mw || maskHeight_!=mh || adaptive_!=adaptive || edgesEnabled_!=edges;
        bool needFeatures=adaptive && settings[1]>0 && (needSurfaces || !features_.texture);
        bool needUnits=unitsWanted && (needSurfaces || !units_.texture || unitWidth_!=uw || unitHeight_!=uh);
        if(!unitsWanted && units_.texture)ReleaseUnits();
        if(!sampler_ || needSurfaces || needFeatures || needUnits || allocGuard_.HasPendingFault()) {
            if(!allocGuard_.TryAllocate(device,w,h,[&] {
                Initialize(device);
                if(needSurfaces) {
                    Reset(true);width_=w;height_=h;
                    maskWidth_=mw;maskHeight_=mh;
                    Make(device,world_,width_,height_,d.Format,false);
                    edgesEnabled_=edges;
                    if(edgesEnabled_) {
                        Make(device,edge_,maskWidth_,maskHeight_,DXGI_FORMAT_R8_UNORM);
                        Make(device,blur_,maskWidth_,maskHeight_,DXGI_FORMAT_R8_UNORM);
                    }
                    Make(device,gain_[0],1,1,DXGI_FORMAT_R32G32B32A32_FLOAT);
                    Make(device,gain_[1],1,1,DXGI_FORMAT_R32G32B32A32_FLOAT);
                    adaptive_=adaptive;
                    if(adaptive_) {
                        Make(device,guide_[0],mw,mh,DXGI_FORMAT_R8G8B8A8_UNORM);
                        Make(device,guide_[1],mw,mh,DXGI_FORMAT_R8G8B8A8_UNORM);
                    }
                }
                if(adaptive_ && settings[1]>0 && !features_.texture)
                    Make(device,features_,mw,mh,DXGI_FORMAT_R16G16B16A16_FLOAT);
                if(unitsWanted && (!units_.texture || unitWidth_!=uw || unitHeight_!=uh)) {
                    InitializeUnits(device);
                    units_=Surface{};unitHold_=false;
                    Make(device,units_,uw,uh,DXGI_FORMAT_R8G8_UNORM);
                    unitWidth_=uw;unitHeight_=uh;
                }
            },[&] {
                Reset(false);
                context->OMSetRenderTargets(1,&output,nullptr);context->RSSetViewports(1,&viewport);
            })) return;
        }
        if(settings[1]<=0)features_=Surface{};
        bool reset=!exposureValid_ || version_!=version || epoch_!=epoch || nowMs-lastMs_>500;
        if(reset) {const float one[]{1,0,0,1};context->ClearRenderTargetView(gain_[0].target.get(),one);
            context->ClearRenderTargetView(gain_[1].target.get(),one);gainIndex_=0;unitHold_=false;}
        // Armed only with a separating style, an active source/history sync and
        // at least one retained frame that carries unit rows. Otherwise exact old path.
        unitsArmed_=unitsWanted && units_.texture && units->syncActive && units->source && AnyUnitRow(units);
        if(!unitsArmed_)unitHold_=false;
        float p[36]{};std::memcpy(p,settings,64);
        p[16]=1.f/maskWidth_;p[17]=1.f/maskHeight_;
        p[18]=reset?1.f/30.f:std::clamp(static_cast<float>((nowMs-lastMs_)/1000),0.f,.1f);p[19]=lutActive?1.f:0.f;
        p[20]=viewport.TopLeftX/width_;p[21]=viewport.TopLeftY/height_;
        p[22]=viewport.Width/width_;p[23]=viewport.Height/height_;
        scanSeconds_=reset || settings[15]<=0?0:std::fmod(scanSeconds_+p[18],NightVisionScanCycleSeconds);
        p[24]=static_cast<float>(scanSeconds_/NightVisionScanCycleSeconds);
        if(unitsArmed_){p[25]=units->style[2];p[28]=units->style[0];p[29]=units->style[1];p[30]=units->style[3];p[31]=1.f;}
        if(styled) {
            p[26]=units->style[4];p[27]=units->style[5];p[32]=units->style[6];p[33]=units->style[7];
            grainSeconds_=reset || units->style[6]<=0?0:std::fmod(grainSeconds_+p[18],1000.0);
            p[34]=static_cast<float>(grainSeconds_);
        }
        lastMs_=nowMs;version_=version;epoch_=epoch;exposureValid_=true;
        ID3D11ShaderResourceView* empty=nullptr;
        context->PSSetShaderResources(0,1,&empty);context->PSSetShaderResources(2,1,&empty);
        context->PSSetShaderResources(4,1,&empty);context->PSSetShaderResources(5,1,&empty);
        context->PSSetShaderResources(7,1,&empty);context->PSSetShaderResources(8,1,&empty);
        context->OMSetRenderTargets(0,nullptr,nullptr);context->CopyResource(world_.texture.get(),composed);
        context->UpdateSubresource(constants_.get(),0,nullptr,p,0,0);
        auto cb=constants_.get();context->VSSetConstantBuffers(7,1,&cb);context->PSSetConstantBuffers(7,1,&cb);
        auto sampler=sampler_.get();context->PSSetSamplers(0,1,&sampler);
        context->VSSetShader(vertex_.get(),nullptr,0);context->OMSetBlendState(nullptr,nullptr,0xffffffff);
        if(unitsArmed_)DrawUnits(context,*units);
        auto draw=[&](ID3D11RenderTargetView* target,ID3D11PixelShader* shader,float w,float h) {
            context->OMSetRenderTargets(1,&target,nullptr);D3D11_VIEWPORT v{0,0,w,h,0,1};context->RSSetViewports(1,&v);
            context->PSSetShader(shader,nullptr,0);context->Draw(3,0);
            // A completed target may be the next pass input; detach before callers bind its SRV.
            context->OMSetRenderTargets(0,nullptr,nullptr);
        };
        auto previousGain=gain_[gainIndex_].source.get();context->PSSetShaderResources(4,1,&previousGain);
        // Scene exposure metering samples the copied world; bind it before the meter.
        auto world=world_.source.get();context->PSSetShaderResources(0,1,&world);
        int next=1-gainIndex_;draw(gain_[next].target.get(),meterShader_.get(),1,1);
        context->PSSetShaderResources(4,1,&empty);gainIndex_=next;
        if(adaptive_) {
            if(settings[1]>0)
                draw(features_.target.get(),featureShader_.get(),static_cast<float>(mw),static_cast<float>(mh));
                draw(guide_[0].target.get(),horizontalShader_.get(),static_cast<float>(mw),static_cast<float>(mh));
                auto guide=guide_[0].source.get();context->PSSetShaderResources(7,1,&guide);
                draw(guide_[1].target.get(),verticalShader_.get(),static_cast<float>(mw),static_cast<float>(mh));
                context->PSSetShaderResources(7,1,&empty);
                for(int iteration=0;iteration<2;iteration++) {
                    int source=iteration==0?1:0,target=1-source;
                    guide=guide_[source].source.get();context->PSSetShaderResources(7,1,&guide);
                    draw(guide_[target].target.get(),jointShader_.get(),static_cast<float>(mw),static_cast<float>(mh));
                    context->PSSetShaderResources(7,1,&empty);
                }
        }
        if(settings[1]>0) {
            if(adaptive_) {
                auto guide=guide_[1].source.get(),features=features_.source.get();
                context->PSSetShaderResources(7,1,&guide);context->PSSetShaderResources(8,1,&features);
            }
            draw(edge_.target.get(),edgeShader_.get(),static_cast<float>(maskWidth_),static_cast<float>(maskHeight_));
            context->PSSetShaderResources(7,1,&empty);context->PSSetShaderResources(8,1,&empty);
            auto edge=edge_.source.get();context->PSSetShaderResources(2,1,&edge);
            draw(blur_.target.get(),blurShader_.get(),static_cast<float>(maskWidth_),static_cast<float>(maskHeight_));
        } // Edge/halo textures are absent when no contour is drawn.
        context->OMSetRenderTargets(1,&output,nullptr);context->RSSetViewports(1,&viewport);
        auto edge=edge_.source.get(),blur=blur_.source.get(),gain=gain_[gainIndex_].source.get();
        auto guide=adaptive_?guide_[1].source.get():nullptr;context->PSSetShaderResources(7,1,&guide);
        context->PSSetShaderResources(2,1,&edge);context->PSSetShaderResources(5,1,&blur);context->PSSetShaderResources(4,1,&gain);
        auto unitMask=unitsArmed_?units_.source.get():nullptr;context->PSSetShaderResources(12,1,&unitMask);
        context->PSSetShader(finalShader_.get(),nullptr,0);context->Draw(3,0);
        context->PSSetShaderResources(0,1,&empty);context->PSSetShaderResources(2,1,&empty);
        context->PSSetShaderResources(4,1,&empty);context->PSSetShaderResources(5,1,&empty);
        context->PSSetShaderResources(7,1,&empty);context->PSSetShaderResources(8,1,&empty);
        context->PSSetShaderResources(12,1,&empty);
    }
};
