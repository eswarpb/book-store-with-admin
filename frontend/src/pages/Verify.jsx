import { useContext, useEffect } from 'react'
import { ShopContext } from '../context/ShopContext'
import { useSearchParams } from 'react-router-dom'
import axios from 'axios'
import { toast } from 'react-toastify'

const Verify = () => {
  const {navigate,token,setCartItems,backendurl}=useContext(ShopContext)
  const [searchParams]=useSearchParams()
  const orderId=searchParams.get('orderId')

  useEffect(()=>{
    if (!token) return

    const verifyPayment=async()=>{
      try{
        const {data}=await axios.post(backendurl+'/api/order/verifystripe',{orderId},{headers:{token}})
        if (data.cartCleared) setCartItems({})
        navigate(data.success ? '/orders' : '/')
      }
      catch(error){
        toast.error(error.message)
      }
    }
    verifyPayment()
  },[backendurl,navigate,orderId,setCartItems,token])

  return <div>Verify</div>
}

export default Verify
