# Read-only Windows render-endpoint diagnostics; optional peak meters, no audio recording.
param([int]$Seconds = 0, [string]$OutputFile = '')
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
using System.Diagnostics;
namespace QuizAudioProbe {
 [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class EnumeratorClass {}
 [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface Enumerator {
  [PreserveSig] int EnumAudioEndpoints(int flow, uint state, out Collection devices);
  [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out Device device);
 }
 [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface Collection { [PreserveSig] int GetCount(out uint count); [PreserveSig] int Item(uint index, out Device device); }
 [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface Device {
  [PreserveSig] int Activate(ref Guid iid, uint context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object value);
  [PreserveSig] int OpenPropertyStore(uint access, out Properties store);
  [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
  [PreserveSig] int GetState(out uint state);
 }
 [StructLayout(LayoutKind.Sequential)] struct Key { public Guid format; public uint id; public Key(string g,uint i){format=new Guid(g);id=i;} }
 [StructLayout(LayoutKind.Explicit, Size=24)] struct Value { [FieldOffset(0)] public ushort type; [FieldOffset(8)] public IntPtr pointer; }
 [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface Properties {
  [PreserveSig] int GetCount(out uint count); [PreserveSig] int GetAt(uint index,out Key key); [PreserveSig] int GetValue(ref Key key,out Value value);
 }
 [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface Meter { [PreserveSig] int GetPeakValue(out float peak); [PreserveSig] int GetMeteringChannelCount(out uint channels); }
 [ComImport, Guid("1CB9AD4C-DBFA-4C32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
 interface Client {
  [PreserveSig] int Initialize(int mode,uint flags,long duration,long periodicity,IntPtr format,IntPtr guid);
  [PreserveSig] int GetBufferSize(out uint size); [PreserveSig] int GetStreamLatency(out long latency); [PreserveSig] int GetCurrentPadding(out uint frames);
  [PreserveSig] int IsFormatSupported(int mode,IntPtr format,out IntPtr closest); [PreserveSig] int GetMixFormat(out IntPtr format);
 }
 public class Endpoint { public string id; public string name; public string[] defaultRoles; public int sampleRate; public int channels; public int bits; public string error; internal Meter meter; }
 public class Sample { public long utcMs; public float[] peaks; }
 public class Result { public Endpoint[] endpoints; public List<Sample> samples = new List<Sample>(); }
 public static class Probe {
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref Value value);
  static void Check(int hr){Marshal.ThrowExceptionForHR(hr);}
  public static Result Read(int seconds) {
   var enumerator=(Enumerator)new EnumeratorClass();Collection collection;Check(enumerator.EnumAudioEndpoints(0,1,out collection));
   var defaults=new Dictionary<int,string>();for(int role=0;role<3;role++){Device d;if(enumerator.GetDefaultAudioEndpoint(0,role,out d)==0){string id;d.GetId(out id);defaults[role]=id;Marshal.ReleaseComObject(d);}}
   uint count;Check(collection.GetCount(out count));var endpoints=new List<Endpoint>();
   for(uint i=0;i<count;i++){
    Device device;Check(collection.Item(i,out device));var endpoint=new Endpoint();device.GetId(out endpoint.id);
    var roles=new List<string>();foreach(var pair in defaults)if(pair.Value==endpoint.id)roles.Add(new[]{"console","multimedia","communications"}[pair.Key]);endpoint.defaultRoles=roles.ToArray();
    try {
     Properties properties;Check(device.OpenPropertyStore(0,out properties));var key=new Key("A45C254E-DF1C-4EFD-8020-67D146A850E0",14);Value value;Check(properties.GetValue(ref key,out value));
     endpoint.name=Marshal.PtrToStringUni(value.pointer);PropVariantClear(ref value);Marshal.ReleaseComObject(properties);
     object meter;var meterId=typeof(Meter).GUID;Check(device.Activate(ref meterId,23,IntPtr.Zero,out meter));endpoint.meter=(Meter)meter;
     object clientObject;var clientId=typeof(Client).GUID;Check(device.Activate(ref clientId,23,IntPtr.Zero,out clientObject));var client=(Client)clientObject;
     IntPtr format;Check(client.GetMixFormat(out format));endpoint.channels=Marshal.ReadInt16(format,2);endpoint.sampleRate=Marshal.ReadInt32(format,4);endpoint.bits=Marshal.ReadInt16(format,14);Marshal.FreeCoTaskMem(format);Marshal.ReleaseComObject(client);
    }catch(Exception error){endpoint.error=error.Message;}
    endpoints.Add(endpoint);Marshal.ReleaseComObject(device);
   }
   var result=new Result{endpoints=endpoints.ToArray()};var clock=Stopwatch.StartNew();
   while(clock.Elapsed.TotalSeconds<seconds){
    var sample=new Sample{utcMs=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),peaks=new float[endpoints.Count]};
    for(int i=0;i<endpoints.Count;i++){float peak;if(endpoints[i].meter!=null&&endpoints[i].meter.GetPeakValue(out peak)==0)sample.peaks[i]=peak;else sample.peaks[i]=-1;}
    result.samples.Add(sample);Thread.Sleep(10);
   }
   foreach(var endpoint in endpoints)if(endpoint.meter!=null)Marshal.ReleaseComObject(endpoint.meter);
   Marshal.ReleaseComObject(collection);Marshal.ReleaseComObject(enumerator);return result;
  }
 }
}
'@
$result = [QuizAudioProbe.Probe]::Read($Seconds)
$json = $result | ConvertTo-Json -Depth 8
if ($OutputFile) {
  $target = [System.IO.Path]::GetFullPath($OutputFile)
  $workspace = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
  if (-not $target.StartsWith($workspace + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Output must stay inside repository' }
  [System.IO.File]::WriteAllText($target, $json, (New-Object System.Text.UTF8Encoding($false)))
  $result.endpoints | Select-Object name,defaultRoles,sampleRate,channels,bits,error
  Write-Output "Saved $($result.samples.Count) meter samples to $target"
} else { Write-Output $json }
