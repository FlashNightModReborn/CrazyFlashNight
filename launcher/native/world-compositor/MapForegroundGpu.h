#pragma once
// Included inside Compositor.cpp, after the immutable capture-frame history.
// Atlas and GPU resources are lazy and optional. All context calls stay on the WGC worker.
struct MapForegroundStats {
    std::atomic<uint64_t> draws{0},uploads{0},samples{0},visible{0},gpuUs{0},errors{0};
    std::atomic<bool> requested{false};
};
struct MapForegroundGpu {
    static constexpr UINT Width=MapPieceLimit*4;
    com_ptr<ID3D11VertexShader> vs;
    com_ptr<ID3D11PixelShader> ps;
    com_ptr<ID3D11Texture2D> rows;
    com_ptr<ID3D11ShaderResourceView> map,poses;
    com_ptr<ID3D11Buffer> slots;
    com_ptr<ID3D11SamplerState> sampler;
    com_ptr<ID3D11BlendState> blend;
    com_ptr<ID3D11Query> timer,start,end,pixels;
    std::array<uint64_t,BulletHistoryCap> uploaded{};
    bool failed=false, measuring=false, probesFailed=false;
    static_assert(BulletHistoryCap==8);
    void Create(ID3D11Device* dev,const MapAtlas& asset) {
        check_hresult(dev->CreateVertexShader(CompositorShaders::MapVS.data,CompositorShaders::MapVS.size,nullptr,vs.put()));
        check_hresult(dev->CreatePixelShader(CompositorShaders::MapPS.data,CompositorShaders::MapPS.size,nullptr,ps.put()));
        D3D11_TEXTURE2D_DESC td{};
        td.MipLevels=td.ArraySize=td.SampleDesc.Count=1;
        td.Format=DXGI_FORMAT_B8G8R8A8_UNORM;td.Width=asset.width;td.Height=asset.height;
        td.BindFlags=D3D11_BIND_SHADER_RESOURCE;td.Usage=D3D11_USAGE_IMMUTABLE;
        D3D11_SUBRESOURCE_DATA top{asset.pixels.data(),td.Width*4,0};
        com_ptr<ID3D11Texture2D> tex;
        check_hresult(dev->CreateTexture2D(&td,&top,tex.put()));
        check_hresult(dev->CreateShaderResourceView(tex.get(),nullptr,map.put()));
        td.Width=Width;td.Height=static_cast<UINT>(BulletHistoryCap);
        td.Format=DXGI_FORMAT_R32G32B32A32_FLOAT;td.Usage=D3D11_USAGE_DEFAULT;
        check_hresult(dev->CreateTexture2D(&td,nullptr,rows.put()));
        check_hresult(dev->CreateShaderResourceView(rows.get(),nullptr,poses.put()));
        D3D11_BUFFER_DESC bd{};bd.ByteWidth=sizeof(float)*4*BulletHistoryCap;bd.BindFlags=D3D11_BIND_CONSTANT_BUFFER;
        check_hresult(dev->CreateBuffer(&bd,nullptr,slots.put()));
        D3D11_SAMPLER_DESC sd{};sd.Filter=D3D11_FILTER_MIN_MAG_LINEAR_MIP_POINT;
        sd.AddressU=sd.AddressV=sd.AddressW=D3D11_TEXTURE_ADDRESS_CLAMP;sd.MaxLOD=D3D11_FLOAT32_MAX;
        check_hresult(dev->CreateSamplerState(&sd,sampler.put()));
        D3D11_BLEND_DESC b{};auto& r=b.RenderTarget[0];
        r.BlendEnable=TRUE;r.SrcBlend=r.SrcBlendAlpha=D3D11_BLEND_ONE;
        r.DestBlend=r.DestBlendAlpha=D3D11_BLEND_INV_SRC_ALPHA;
        r.BlendOp=r.BlendOpAlpha=D3D11_BLEND_OP_ADD;r.RenderTargetWriteMask=D3D11_COLOR_WRITE_ENABLE_ALL;
        check_hresult(dev->CreateBlendState(&b,blend.put()));
    }
    // One asynchronous sample on explicit diagnostic requests. No readback or flush on the normal path.
    bool Sample(ID3D11Device* d,ID3D11DeviceContext* c,MapForegroundStats& stats) {
        if(probesFailed)return false;
        if(measuring) {
            D3D11_QUERY_DATA_TIMESTAMP_DISJOINT freq{};
            UINT64 a=0,b=0,n=0;
            constexpr UINT flags=D3D11_ASYNC_GETDATA_DONOTFLUSH;
            if(c->GetData(timer.get(),&freq,sizeof(freq),flags)!=S_OK ||
                c->GetData(start.get(),&a,sizeof(a),flags)!=S_OK || c->GetData(end.get(),&b,sizeof(b),flags)!=S_OK ||
                c->GetData(pixels.get(),&n,sizeof(n),flags)!=S_OK)return false;
            measuring=false;
            if(!freq.Disjoint && freq.Frequency && b>=a){
                stats.gpuUs=(b-a)*1000000ULL/freq.Frequency;
                if(n)++stats.visible;
                ++stats.samples;
            }
        }
        if(!stats.requested.exchange(false))return false;
        if(!timer) {
            D3D11_QUERY_DESC q{D3D11_QUERY_TIMESTAMP,0};
            if(FAILED(d->CreateQuery(&q,start.put()))||FAILED(d->CreateQuery(&q,end.put())))return !(probesFailed=true);
            q.Query=D3D11_QUERY_TIMESTAMP_DISJOINT;
            if(FAILED(d->CreateQuery(&q,timer.put())))return !(probesFailed=true);
            q.Query=D3D11_QUERY_OCCLUSION;
            if(FAILED(d->CreateQuery(&q,pixels.put())))return !(probesFailed=true);
        }
        c->Begin(timer.get());c->Begin(pixels.get());c->End(start.get());return true;
    }
    void Draw(ID3D11Device* d,ID3D11DeviceContext* c,ID3D11ShaderResourceView* source,
        const MapAtlas& asset,const std::vector<std::shared_ptr<const BulletFrameSnapshot>>& history,
        uint64_t scene,bool lut,MapForegroundStats& stats) {
        if(failed || !scene || history.empty())return;
        if(!map) {
            try { Create(d,asset); }
            catch(...) {failed=true;++stats.errors;return;}
        }
        float data[BulletHistoryCap*4]{};
        UINT maxCount=0,used=0;
        // Same newest-first order as SetCameraHistory. Skip a colliding old slot on retransmission.
        for(size_t i=0;i<history.size() && i<BulletHistoryCap;i++){
            const auto& shot=*history[history.size()-1-i];
            if(!shot.decor || shot.decor->scene!=scene || shot.ordinaryFrame!=shot.chainFrame)continue;
            const UINT row=static_cast<UINT>(shot.version%BulletHistoryCap);
            if(used&(1u<<row))continue;
            used|=1u<<row;
            const auto& values=shot.decor->values;
            UINT count=static_cast<UINT>(values.size()/16);
            if(!count)continue;
            if(uploaded[row]!=shot.version) {
                D3D11_BOX rect{0,row,0,count*4,row+1,1};
                c->UpdateSubresource(rows.get(),0,&rect,values.data(),count*64,0);
                uploaded[row]=shot.version;++stats.uploads;
            }
            data[i*4]=static_cast<float>(row);data[i*4+1]=static_cast<float>(count);data[i*4+2]=lut?1.f:0.f;
            maxCount=std::max(maxCount,count);
        }
        if(!maxCount)return;
        bool sample=Sample(d,c,stats);
        c->UpdateSubresource(slots.get(),0,nullptr,data,0,0);
        auto buf=slots.get(); c->VSSetConstantBuffers(9,1,&buf);
        ID3D11ShaderResourceView* inputs[2]={source,poses.get()};
        c->VSSetShaderResources(10,2,inputs);
        auto art=map.get();auto filtering=sampler.get();c->PSSetShaderResources(12,1,&art);c->PSSetSamplers(12,1,&filtering);
        c->VSSetShader(vs.get(),nullptr,0);c->PSSetShader(ps.get(),nullptr,0);
        c->OMSetBlendState(blend.get(),nullptr,0xffffffff);
        c->DrawInstanced(6,maxCount,0,0);
        c->OMSetBlendState(nullptr,nullptr,0xffffffff);
        ID3D11ShaderResourceView* empty[2]={};c->VSSetShaderResources(10,2,empty);c->PSSetShaderResources(12,1,empty);
        if(sample){c->End(end.get());c->End(pixels.get());c->End(timer.get());measuring=true;}
        ++stats.draws;
    }
};
