import {registerRootComponent} from 'expo';
import React,{useRef,useState} from 'react';
import {Modal,Pressable,Text,View} from 'react-native';
import {SafeAreaView,SafeAreaProvider} from 'react-native-safe-area-context';
import {CameraView,useCameraPermissions} from 'expo-camera';
import * as SQLite from 'expo-sqlite';
import {WebView} from 'react-native-webview';
import html from './web-bundle';

const server=(process.env.EXPO_PUBLIC_LOJA_URL || '').replace(/\/$/,'');
const storage=SQLite.openDatabaseAsync('loja.db').then(async db=>{
  await db.execAsync('PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS pdv (id integer PRIMARY KEY, data text NOT NULL)');
  return db;
});
const source={html,baseUrl:'https://loja-pdv.local/'};
function App(){
  const web=useRef(null);
  const scanRequest=useRef(null);
  const [camera,setCamera]=useState(false);
  const [permission,askPermission]=useCameraPermissions();
  const reply=(id,result,error,status)=>{
    const envelope=JSON.stringify({id,result,error,status});
    web.current?.injectJavaScript('window.lojaReply('+envelope+');true;');
  };
  function finish(code){
    if(!scanRequest.current)return;
    reply(scanRequest.current,code);
    scanRequest.current=null;
    setCamera(false);
  }
  async function message(event){
    const {id,action,data}=JSON.parse(event.nativeEvent.data);
    try{
      if(action==='scan'){
        const allowed=permission?.granted || (await askPermission()).granted;
        if(!allowed)throw new Error('Permita o uso da câmera ou faça a busca manual.');
        scanRequest.current=id;
        setCamera(true);
        return;
      }
      if(action==='api'){
        if(!/^https:\/\//.test(server))throw new Error('Configure a URL HTTPS do servidor no app.');
        if(!['state','sync'].includes(data.path.split('?')[0]))throw new Error('Rota inválida.');
        const response=await fetch(server+'/api/'+data.path,{method:data.body?'POST':'GET',headers:{'Content-Type':'application/json',...(data.token?{Authorization:'Bearer '+data.token}:{}),...(data.device?{'X-PDV-Device':data.device}:{})},body:data.body?JSON.stringify(data.body):undefined});
        const result=await response.json();
        if(!response.ok)return reply(id,null,result.error,response.status);
        return reply(id,result);
      }
      const db=await storage;
      if(action==='read'){
        const row=await db.getFirstAsync('SELECT data FROM pdv WHERE id=1');
        return reply(id,row?JSON.parse(row.data):null);
      }
      if(action==='write'){
        await db.runAsync('INSERT INTO pdv(id,data) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',JSON.stringify(data));
        return reply(id,true);
      }
      throw new Error('Função indisponível.');
    }catch(error){reply(id,null,error.message,action==='api'?503:undefined);}
  }
  return <SafeAreaProvider><SafeAreaView style={{flex:1,backgroundColor:'#17365d'}}>
    <WebView ref={web} source={source} originWhitelist={['https://loja-pdv.local','about:blank']} onMessage={message} allowFileAccess={false} onShouldStartLoadWithRequest={r=>r.url.startsWith(source.baseUrl) || r.url==='about:blank'} />
    <Modal visible={camera} animationType="slide" onRequestClose={()=>finish(null)}>
      <SafeAreaView style={{flex:1,backgroundColor:'#17365d'}}>
        <View style={{padding:18}}><Text style={{color:'#fff',fontSize:18}}>Aponte para o código de barras</Text></View>
        <CameraView style={{flex:1}} facing="back" onBarcodeScanned={({data})=>finish(data)} />
        <Pressable onPress={()=>finish({manual:true})} style={{backgroundColor:'#ff9a54',padding:18}}><Text>Fazer manualmente</Text></Pressable>
        <Pressable onPress={()=>finish(null)} style={{backgroundColor:'#fff',padding:18}}><Text>Voltar</Text></Pressable>
      </SafeAreaView>
    </Modal>
  </SafeAreaView></SafeAreaProvider>;
}
registerRootComponent(App);
